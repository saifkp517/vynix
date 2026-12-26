// The local player's slam cooldown, and stomps waiting to be drawn, in plain module memory like lib/fireballs.ts: the
// player's own slam (at once, without waiting for the server) and everyone
// else's 'stomped' events go in, StompRenderer takes them out.
import { canAfford, manaShortfall } from '@/lib/mana';
import type { Vec3Like } from '../../shared/fireball';
import { STOMP_COOLDOWN_MS, STOMP_MANA_COST } from '../../shared/stomp';

/** 'stomped': where the slammer's feet were, and how far the wave reaches, and its damage multiplier (distancePower). */
export interface StompedPayload {
  id: string;
  point: Vec3Like;
  radius: number;
  power: number;
}

const MAX_PENDING = 8;
const pending: StompedPayload[] = [];

export function queueStomp(stomp: StompedPayload) {
  if (pending.length < MAX_PENDING) pending.push(stomp);
}
export const takeStomp = (): StompedPayload | undefined => pending.shift();

/** An ordinary touchdown, for a little dust at the feet. */
export interface Landing { x: number; y: number; z: number; speed: number; }
const landings: Landing[] = [];
export function queueLanding(x: number, y: number, z: number, speed: number) {
  if (landings.length < MAX_PENDING) landings.push({ x, y, z, speed });
}
export const takeLanding = (): Landing | undefined => landings.shift();

export function resetStomps() {
  pending.length = 0;
  landings.length = 0;
  slamReadyAt = 0;
}

// ── Cooldown ─────────────────────────────────────────────────────────────────

let slamReadyAt = 0;

/** True when the local player may slam now: cooldown over and mana for it. */
export const isSlamReady = (now = performance.now()) => now >= slamReadyAt && canAfford(STOMP_MANA_COST);

/** Starts the local cooldown, on landing (the server enforces its own). */
export function startSlamCooldown(now = performance.now()) {
  slamReadyAt = now + STOMP_COOLDOWN_MS;
}

/** 0 when ready, up to 1 right after a slam, or while mana for it is missing. Drives the HUD rings. */
export function slamCooldownRemaining(now = performance.now()): number {
  const cooldown = Math.min(1, Math.max(0, (slamReadyAt - now) / STOMP_COOLDOWN_MS));
  return Math.max(cooldown, manaShortfall(STOMP_MANA_COST));
}
