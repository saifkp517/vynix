// Touch aim assist: "slowdown + pull". Desktop mouse aim never goes through here.
//
// Angle convention (copied from TPP.tsx, which owns it):
//   cameraAngles = { horizontal: h, vertical: v }
//   forward = ( -sin h * cos v,  -sin v,  -cos h * cos v )
//   look input:  h -= dx   (finger right => h falls => forward.x rises => look right)
//                v += dy   (finger down  => v rises => forward.y falls => look down)
// Inverse, for a unit direction d:  h = atan2(-d.x, -d.z),  v = -asin(d.y).
//
// Per frame TPP calls aimAssistBegin() before applying the look delta (it picks
// the target and scales the delta = friction) and aimAssistEnd() after (it nudges
// the angles = pull + target tracking). Everything here reuses module-level
// scratch objects: no per-frame allocation, one raycast at most every
// losRecheckMs for the chosen target.
import { Raycaster, Vector3, type Object3D } from 'three';
import { isRayBlocked } from './shotRay';
import { PLAYER_RADIUS } from '@/types/types';

const DEG = Math.PI / 180;

export const AIM_ASSIST = {
  /** Cone half-angle, measured from the target's body surface (not its centre). */
  coneHalfAngleDeg: 14,
  /** Metres. Remote players are only rendered within 40 m (Opponent.tsx), so
   *  assisting an invisible one would feel like a ghost pulling the camera. */
  maxRange: 40,
  /** Target sphere radius; matches the server hitbox and the rendered sphere. */
  bodyRadius: PLAYER_RADIUS,
  /** Centre mass sits this far below the (eye-level) player position. */
  centerMassYOffset: -1.5,

  /** Look-delta multiplier with the crosshair on the body; eases to 1 at the cone edge. */
  frictionMin: 0.25,

  /** Pull = min(pullMaxDegPerSec, pullGainPerSec * offset), faded to 0 at the cone edge. */
  pullGainPerSec: 2.5,
  pullMaxDegPerSec: 15,
  /** Fraction of the target's own angular motion (strafing, or us moving) we follow. */
  trackFraction: 0.8,
  /** Hard cap on the tracking step per second so a teleport/respawn can't yank the camera. */
  trackMaxDegPerSec: 60,

  /** Pull/tracking only run if the player gave look/move input this recently... */
  inputGraceMs: 300,
  /** ...or the target is moving faster than this (m/s). */
  targetMovingSpeed: 0.5,

  /** Line-of-sight raycast cadence for the chosen target. */
  losRecheckMs: 100,
  /** Frame dt clamp (s). */
  maxDt: 0.05,
};

/** Live, interpolated remote-player transforms. Opponent.tsx fills this with
 *  the same vectors it renders from (position is eye level, like the server's). */
export interface AimTarget {
  position: Vector3;
  velocity: Vector3;
}
export const aimTargets = new Map<string, AimTarget>();

// ---- pure math ----------------------------------------------------------

/** Farthest up or down anyone can look. Straight down has no "up" left, so the picture would flip over. */
export const MAX_PITCH = (85 * Math.PI) / 180;

/** Camera-angle space -> forward unit vector (matches TPP's `forward`). */
export function anglesToForward(h: number, v: number, out: Vector3): Vector3 {
  const cv = Math.cos(v);
  return out.set(-Math.sin(h) * cv, -Math.sin(v), -Math.cos(h) * cv);
}

/** Unit direction -> camera-angle space. */
export function directionToAngles(d: Vector3, out: { h: number; v: number }) {
  out.h = Math.atan2(-d.x, -d.z);
  out.v = -Math.asin(Math.max(-1, Math.min(1, d.y)));
  return out;
}

/** Wrap an angle difference into [-PI, PI]. */
export function wrapAngle(a: number): number {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

const smoothstep = (t: number) => {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
};

/** Look-delta multiplier: frictionMin on the body, easing to 1 at the cone edge. */
export function frictionFactor(edgeOffsetRad: number): number {
  const t = smoothstep(edgeOffsetRad / (AIM_ASSIST.coneHalfAngleDeg * DEG));
  return AIM_ASSIST.frictionMin + (1 - AIM_ASSIST.frictionMin) * t;
}

/** Pull speed in rad/s for an angular offset to the target centre, fading out at the cone edge. */
export function pullRate(centerOffsetRad: number, edgeOffsetRad: number): number {
  const fade = 1 - smoothstep(edgeOffsetRad / (AIM_ASSIST.coneHalfAngleDeg * DEG));
  const rate = Math.min(AIM_ASSIST.pullMaxDegPerSec * DEG, AIM_ASSIST.pullGainPerSec * centerOffsetRad);
  return rate * fade;
}

// ---- per-frame state (module scratch) ------------------------------------

const fwd = new Vector3();
const toTarget = new Vector3();
const losDir = new Vector3();
const ang = { h: 0, v: 0 };
const raycaster = new Raycaster();

const cur = {
  active: false,
  id: '',
  edgeOffset: 0,
  targetH: 0,
  targetV: 0,
  moving: false,
};
const prev = { id: '', h: 0, v: 0, valid: false };
const los = { id: '', at: 0, clear: true };
let lastInputAt = 0;

// pickTarget's forEach state (module-level so the callback allocates nothing)
const pick = {
  originX: 0, originY: 0, originZ: 0,
  best: '', bestAngle: 0, bestEdge: 0,
  bestX: 0, bestY: 0, bestZ: 0, bestSpeed: 0,
};

function consider(t: AimTarget, id: string) {
  const dx = t.position.x - pick.originX;
  const dy = t.position.y + AIM_ASSIST.centerMassYOffset - pick.originY;
  const dz = t.position.z - pick.originZ;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (dist > AIM_ASSIST.maxRange || dist < 1e-3) return;
  const cos = (fwd.x * dx + fwd.y * dy + fwd.z * dz) / dist;
  if (cos <= 0) return;
  const angle = Math.acos(cos > 1 ? 1 : cos);
  const body = Math.asin(Math.min(1, AIM_ASSIST.bodyRadius / dist));
  const edge = angle > body ? angle - body : 0;
  if (edge > AIM_ASSIST.coneHalfAngleDeg * DEG) return;
  if (pick.best === '' || angle < pick.bestAngle) {
    pick.best = id;
    pick.bestAngle = angle;
    pick.bestEdge = edge;
    pick.bestX = dx; pick.bestY = dy; pick.bestZ = dz;
    pick.bestSpeed = Math.hypot(t.velocity.x, t.velocity.z);
  }
}

function resetTracking() {
  cur.active = false;
  prev.valid = false;
  los.id = '';
}

/** Cached (losRecheckMs) obstacle raycast from the camera to the target's centre mass. */
function lineOfSightClear(id: string, origin: Vector3, dirX: number, dirY: number, dirZ: number, dist: number, obstacles: Object3D[], now: number) {
  if (los.id === id && now - los.at < AIM_ASSIST.losRecheckMs) return los.clear;
  losDir.set(dirX, dirY, dirZ).normalize();
  // Same occluders as a real shot: trunks, canopies and terrain block.
  los.clear = !isRayBlocked(raycaster, origin, losDir, obstacles, Math.max(0, dist - AIM_ASSIST.bodyRadius));
  los.id = id;
  los.at = now;
  return los.clear;
}

/**
 * Step 1 (before the look delta is applied): pick the target and apply friction.
 * Scales `look` in place. `steering` = the player moved or looked this frame.
 */
export function aimAssistBegin(
  angles: { horizontal: number; vertical: number },
  look: { dx: number; dy: number },
  cameraPos: Vector3,
  obstacles: Object3D[],
  steering: boolean,
  now: number,
) {
  if (steering) lastInputAt = now;

  anglesToForward(angles.horizontal, angles.vertical, fwd);
  pick.originX = cameraPos.x; pick.originY = cameraPos.y; pick.originZ = cameraPos.z;
  pick.best = '';
  aimTargets.forEach(consider);

  if (pick.best === '') {
    resetTracking();
    return;
  }
  if (!lineOfSightClear(pick.best, cameraPos, pick.bestX, pick.bestY, pick.bestZ, Math.hypot(pick.bestX, pick.bestY, pick.bestZ), obstacles, now)) {
    resetTracking();
    return;
  }

  toTarget.set(pick.bestX, pick.bestY, pick.bestZ).normalize();
  directionToAngles(toTarget, ang);
  cur.active = true;
  cur.id = pick.best;
  cur.edgeOffset = pick.bestEdge;
  cur.targetH = ang.h;
  cur.targetV = ang.v;
  cur.moving = pick.bestSpeed > AIM_ASSIST.targetMovingSpeed;

  const f = frictionFactor(pick.bestEdge);
  look.dx *= f;
  look.dy *= f;
}

/**
 * Step 2 (after the look delta is applied): pull toward centre mass and follow
 * the target's own angular motion. Mutates `angles`. Does nothing without
 * recent player input or a moving target (no aimbot feel).
 */
export function aimAssistEnd(angles: { horizontal: number; vertical: number }, dt: number, now: number) {
  if (!cur.active) return;
  const step = Math.min(dt, AIM_ASSIST.maxDt);

  // Tracking: follow the change in the target's bearing since last frame.
  const sameTarget = prev.valid && prev.id === cur.id;
  const dTH = sameTarget ? wrapAngle(cur.targetH - prev.h) : 0;
  const dTV = sameTarget ? cur.targetV - prev.v : 0;
  prev.id = cur.id;
  prev.h = cur.targetH;
  prev.v = cur.targetV;
  prev.valid = true;

  const recentInput = now - lastInputAt <= AIM_ASSIST.inputGraceMs;
  if (!recentInput && !cur.moving) return;

  let addH = 0;
  let addV = 0;

  if (sameTarget) {
    const cap = AIM_ASSIST.trackMaxDegPerSec * DEG * step;
    addH += Math.max(-cap, Math.min(cap, dTH * AIM_ASSIST.trackFraction));
    addV += Math.max(-cap, Math.min(cap, dTV * AIM_ASSIST.trackFraction));
  }

  const dH = wrapAngle(cur.targetH - (angles.horizontal + addH));
  const dV = cur.targetV - (angles.vertical + addV);
  const offset = Math.hypot(dH * Math.cos(angles.vertical), dV);
  if (offset > 1e-6) {
    const move = Math.min(offset, pullRate(offset, cur.edgeOffset) * step);
    const k = move / offset;
    addH += dH * k;
    addV += dV * k;
  }

  angles.horizontal += addH;
  angles.vertical = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, angles.vertical + addV));
}

/** Drop all assist state (touch input stopped, player died, UI opened). */
export function aimAssistReset() {
  resetTracking();
}
