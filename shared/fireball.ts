// Fireball flight, shared by the server (authoritative simulation, bot aim) and
// the client (predicted local fireballs, remote fireballs). Both sides evaluate
// the same closed-form path from the same launch values, so a fireball drawn on
// a screen is where the server's copy is, with no per-frame synchronisation.
//
// Self-contained (no imports), like shared/terrain.ts: client and server
// resolve packages from different node_modules trees.

/** Launch speed, units per second. */
export const FIREBALL_SPEED = 45;
/** Downward acceleration (units per second squared). "Slight": the world's is ~39. */
export const FIREBALL_GRAVITY = 4;
/** A fireball that has hit nothing after this long fizzles out. */
export const FIREBALL_MAX_LIFE_S = 3;
/** Collision radius of the fireball itself. */
export const FIREBALL_RADIUS = 0.5;
/** Minimum time between two casts by the same player. */
export const FIREBALL_COOLDOWN_MS = 700;
/** Blast radius around the detonation point. */
export const EXPLOSION_RADIUS = 6;

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

/** Where a fireball launched from `origin` with velocity `v0` is after `t` seconds. */
export function fireballPositionAt<T extends Vec3Like>(origin: Vec3Like, v0: Vec3Like, t: number, out: T): T {
  out.x = origin.x + v0.x * t;
  out.y = origin.y + v0.y * t - 0.5 * FIREBALL_GRAVITY * t * t;
  out.z = origin.z + v0.z * t;
  return out;
}

/**
 * Unit launch direction that makes a fireball (speed FIREBALL_SPEED, gravity
 * FIREBALL_GRAVITY) pass through `target` when fired from `origin`: the aim is
 * lifted by the drop expected over the flight time, which is itself solved by
 * a few fixed-point iterations. Writes into `out`.
 */
export function fireballLaunchDirection(origin: Vec3Like, target: Vec3Like, out: Vec3Like): Vec3Like {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const dz = target.z - origin.z;
  let t = Math.hypot(dx, dy, dz) / FIREBALL_SPEED;
  let ax = dx;
  let ay = dy;
  let az = dz;
  for (let i = 0; i < 4; i++) {
    ay = dy + 0.5 * FIREBALL_GRAVITY * t * t;
    t = Math.hypot(ax, ay, az) / FIREBALL_SPEED;
  }
  const len = Math.hypot(ax, ay, az);
  if (len < 1e-6) {
    out.x = 0;
    out.y = 0;
    out.z = 1;
    return out;
  }
  out.x = ax / len;
  out.y = ay / len;
  out.z = az / len;
  return out;
}
