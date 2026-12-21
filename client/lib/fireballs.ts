// Client-side fireball state, kept in plain module memory (like lib/input.ts) so
// the socket hook can feed it and the scene's frame loop can read it without
// React state or per-frame allocation.
//
// Flight is the closed-form path from shared/fireball.ts, the same one the
// server simulates, so a fireball only needs its launch values and an age:
//   - the local cast spawns a PREDICTED fireball at once (age 0);
//   - 'fireballSpawned' for our own cast is matched to it by clientId and just
//     adopts the server id (or re-syncs if the server moved the origin);
//   - everyone else's 'fireballSpawned' creates a fireball that starts `age`
//     seconds into its flight;
//   - 'fireballExploded' removes it and queues an explosion for the renderer.
// A fireball never explodes on its own here: it only hides itself if it passes
// through the terrain before the server's verdict arrives.

import {
  FIREBALL_COOLDOWN_MS,
  FIREBALL_MAX_LIFE_S,
  fireballPositionAt,
  type Vec3Like,
} from '../../shared/fireball';
import { terrainRayDistance } from '../../shared/terrain';
import { playSound } from '@/lib/sound';
import { attackCost, canAffordAttack, useManaStore } from '@/lib/mana';

export const MAX_FIREBALLS = 32;
/** A predicted fireball the server never confirmed is dropped after this long. */
const UNCONFIRMED_GRACE_S = 1.2;
/** Fireballs are drawn this long past FIREBALL_MAX_LIFE_S before being dropped. */
const EXPIRY_SLACK_S = 0.4;

export interface LiveFireball {
  active: boolean;
  /** Server id; empty until the server confirms a predicted fireball. */
  id: string;
  /** Client-generated id of a fireball this client cast (matches the echo). */
  clientId: string;
  casterId: string;
  mine: boolean;
  origin: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  /** Seconds since launch. */
  age: number;
  /** Current position, refreshed by updateFireballs. */
  x: number;
  y: number;
  z: number;
  /** Hit the terrain locally and is waiting for the server's explosion. */
  frozen: boolean;
  /** Seconds of trail emission carried over between frames (owned by the renderer). */
  trailCarry: number;
}

export const fireballs: LiveFireball[] = Array.from({ length: MAX_FIREBALLS }, () => ({
  active: false,
  id: '',
  clientId: '',
  casterId: '',
  mine: false,
  origin: { x: 0, y: 0, z: 0 },
  velocity: { x: 0, y: 0, z: 0 },
  age: 0,
  x: 0,
  y: 0,
  z: 0,
  frozen: false,
  trailCarry: 0,
}));

function allocate(): LiveFireball {
  let oldest = fireballs[0];
  for (const f of fireballs) {
    if (!f.active) return f;
    if (f.age > oldest.age) oldest = f;
  }
  return oldest; // pool full: recycle the oldest
}

function launch(f: LiveFireball, o: Vec3Like, v: Vec3Like, age: number) {
  f.active = true;
  f.frozen = false;
  f.trailCarry = 0;
  f.origin.x = o.x; f.origin.y = o.y; f.origin.z = o.z;
  f.velocity.x = v.x; f.velocity.y = v.y; f.velocity.z = v.z;
  f.age = age;
  fireballPositionAt(f.origin, f.velocity, age, f);
}

// ── Local player's position (for sound distance) ─────────────────────────────

const localPos = { x: 0, y: 0, z: 0 };
export function setLocalPlayerPosition(x: number, y: number, z: number) {
  localPos.x = x; localPos.y = y; localPos.z = z;
}

/** Volume (0..1) of a sound at (x, y, z) heard from the local player: full inside 15 units, silent past 120. */
export function volumeAt(x: number, y: number, z: number, max = 1): number {
  const d = Math.hypot(x - localPos.x, y - localPos.y, z - localPos.z);
  if (d <= 15) return max;
  if (d >= 120) return 0;
  return max * (1 - (d - 15) / 105);
}

// ── Cooldown (of whichever attack our role has) ─────────────────────────────────────────────────────────────────

let castReadyAt = 0;
let castCooldownMs = FIREBALL_COOLDOWN_MS;

/** The cooldown alone, whatever the mana. */
export const isCooldownOver = (now = performance.now()) => now >= castReadyAt;
/** True when the local player may attack now: cooldown over and mana for it. */
export const isCastReady = (now = performance.now()) => isCooldownOver(now) && canAffordAttack();

/** Starts the local cooldown (the server enforces its own). */
export function startCastCooldown(ms = FIREBALL_COOLDOWN_MS, now = performance.now()) {
  castCooldownMs = ms;
  castReadyAt = now + ms;
}

/**
 * 0 when ready, up to 1 right after a cast. Drives the HUD rings and the orb:
 * whichever is further from ready counts, the cooldown or the mana still
 * missing for the next attack.
 */
export function castCooldownRemaining(now = performance.now()): number {
  const cooldown = Math.min(1, Math.max(0, (castReadyAt - now) / castCooldownMs));
  const shortfall = Math.min(1, Math.max(0, 1 - useManaStore.getState().mana / attackCost()));
  return Math.max(cooldown, shortfall);
}

// ── Spawning and removal ─────────────────────────────────────────────────────

let clientSeq = 0;
/** A fresh id for a cast, unique within this page load. */
export const newClientId = () => `${Date.now().toString(36)}-${(clientSeq++).toString(36)}`;

/** Predicted fireball for a cast we just made. */
export function spawnLocalFireball(clientId: string, casterId: string, origin: Vec3Like, velocity: Vec3Like) {
  const f = allocate();
  launch(f, origin, velocity, 0);
  f.id = '';
  f.clientId = clientId;
  f.casterId = casterId;
  f.mine = true;
  playSound('cast', { volume: 0.5, rate: 0.7 });
}

export interface FireballSpawnedPayload {
  id: string;
  clientId?: string | null;
  casterId: string;
  origin: Vec3Like;
  velocity: Vec3Like;
  age?: number;
}

const near = (a: Vec3Like, b: Vec3Like, tol: number) =>
  Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol && Math.abs(a.z - b.z) <= tol;

/**
 * 'fireballSpawned'. `myId` is our socket id and `oneWayMs` half our last
 * round trip: when a predicted fireball needs re-syncing, the server's copy is
 * that much older by the time the message arrives.
 */
export function onFireballSpawned(p: FireballSpawnedPayload, myId: string, oneWayMs: number) {
  if (p.casterId === myId && p.clientId) {
    for (const f of fireballs) {
      if (f.active && f.mine && f.id === '' && f.clientId === p.clientId) {
        f.id = p.id;
        // The server may have pulled the origin back to near the caster:
        // adopt its path if ours disagrees.
        if (!near(f.origin, p.origin, 0.5) || !near(f.velocity, p.velocity, 0.5)) {
          launch(f, p.origin, p.velocity, (p.age ?? 0) + oneWayMs / 1000);
        }
        return;
      }
    }
  }
  const f = allocate();
  launch(f, p.origin, p.velocity, p.age ?? 0);
  f.id = p.id;
  f.clientId = '';
  f.casterId = p.casterId;
  f.mine = p.casterId === myId;
  if (!f.mine) {
    const v = volumeAt(f.x, f.y, f.z, 0.5);
    if (v > 0.02) playSound('cast', { volume: v, rate: 0.7 });
  }
}

export interface PendingExplosion {
  x: number;
  y: number;
  z: number;
  fizzled: boolean;
  /** Stopped by a shield without hurting anyone: drawn blue. */
  blocked: boolean;
  /** Who cast it, so the explosion can take their level's colour and size. */
  casterId: string;
  /** Blast size override (volatile flask), else 0 to use the caster's level. */
  radiusScale: number;
  /** Blast size multiplier for how far the fireball flew. */
  reach: number;
}

const MAX_PENDING_EXPLOSIONS = 16;
export const pendingExplosions: PendingExplosion[] = Array.from({ length: MAX_PENDING_EXPLOSIONS }, () => ({
  x: 0, y: 0, z: 0, fizzled: false, blocked: false, casterId: '', radiusScale: 0, reach: 1,
}));
let pendingCount = 0;

/** Number of queued explosions; FireballRenderer drains them with takeExplosion. */
export const explosionsPending = () => pendingCount;
export function takeExplosion(): PendingExplosion | null {
  return pendingCount > 0 ? pendingExplosions[--pendingCount] : null;
}

export interface FireballExplodedPayload {
  id: string;
  point: Vec3Like;
  fizzled?: boolean;
  blocked?: boolean;
  radiusScale?: number;
  reach?: number;
}

/** 'fireballExploded': drop the fireball and queue its explosion for drawing. */
export function onFireballExploded(p: FireballExplodedPayload) {
  let casterId = '';
  for (const f of fireballs) {
    if (f.active && f.id === p.id) {
      casterId = f.casterId;
      f.active = false;
      break;
    }
  }
  if (pendingCount < MAX_PENDING_EXPLOSIONS) {
    const e = pendingExplosions[pendingCount++];
    e.x = p.point.x; e.y = p.point.y; e.z = p.point.z;
    e.fizzled = p.fizzled === true;
    e.blocked = p.blocked === true;
    e.casterId = casterId;
    e.radiusScale = p.radiusScale ?? 0;
    e.reach = p.reach ?? 1;
  }
}

/** Drops everything (match over / unmount). */
export function resetFireballs() {
  for (const f of fireballs) f.active = false;
  pendingCount = 0;
  castReadyAt = 0;
}

// ── Per-frame update ─────────────────────────────────────────────────────────

const _prev = { x: 0, y: 0, z: 0 };

/** Advances every fireball by `dt` seconds and retires stale ones. Allocation-free. */
export function updateFireballs(dt: number) {
  for (const f of fireballs) {
    if (!f.active) continue;
    f.age += dt;
    if (f.age > FIREBALL_MAX_LIFE_S + EXPIRY_SLACK_S || (f.id === '' && f.age > UNCONFIRMED_GRACE_S)) {
      f.active = false;
      continue;
    }
    if (f.frozen) continue;

    _prev.x = f.x; _prev.y = f.y; _prev.z = f.z;
    fireballPositionAt(f.origin, f.velocity, f.age, f);

    // Through the ground before the server's verdict arrives? Hide until it does.
    const dx = f.x - _prev.x;
    const dy = f.y - _prev.y;
    const dz = f.z - _prev.z;
    const len = Math.hypot(dx, dy, dz);
    if (len > 1e-4) {
      const hit = terrainRayDistance(_prev.x, _prev.y, _prev.z, dx / len, dy / len, dz / len, len, Math.min(0.75, len / 2));
      if (hit < len) f.frozen = true;
    }
  }
}

// ── Knockback (server -> TPP) ────────────────────────────────────────────────

const pendingKnockback = { x: 0, y: 0, z: 0, any: false };

/** 'knockback': queued until the next frame of the local player's movement loop. */
export function pushKnockback(impulse: Vec3Like) {
  pendingKnockback.x += impulse.x;
  pendingKnockback.y += impulse.y;
  pendingKnockback.z += impulse.z;
  pendingKnockback.any = true;
}

/** Takes and clears the queued impulse; null when there is none. */
export function takeKnockback(out: Vec3Like): Vec3Like | null {
  if (!pendingKnockback.any) return null;
  out.x = pendingKnockback.x; out.y = pendingKnockback.y; out.z = pendingKnockback.z;
  pendingKnockback.x = pendingKnockback.y = pendingKnockback.z = 0;
  pendingKnockback.any = false;
  return out;
}

// ── Camera shake ─────────────────────────────────────────────────────────────

/** Largest shake offset (world units) the camera is ever given. */
export const MAX_SHAKE = 0.7;
const SHAKE_DECAY_PER_S = 7;
let shake = 0;

/** Adds shake; the total never exceeds MAX_SHAKE. */
export function addCameraShake(amount: number) {
  shake = Math.min(MAX_SHAKE, shake + amount);
}

/** A random offset of the current shake size; decays the shake by `dt`. */
export function sampleCameraShake(out: Vec3Like, dt: number): Vec3Like {
  if (shake < 0.005) {
    shake = 0;
    out.x = out.y = out.z = 0;
    return out;
  }
  out.x = (Math.random() * 2 - 1) * shake;
  out.y = (Math.random() * 2 - 1) * shake;
  out.z = (Math.random() * 2 - 1) * shake;
  shake *= Math.exp(-SHAKE_DECAY_PER_S * dt);
  return out;
}
