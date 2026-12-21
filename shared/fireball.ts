// Fireball flight, shared by the server (authoritative simulation, bot aim) and
// the client (predicted local fireballs, remote fireballs). Both sides evaluate
// the same closed-form path from the same launch values, so a fireball drawn on
// a screen is where the server's copy is, with no per-frame synchronisation.
//
// Self-contained (no imports), like shared/terrain.ts: client and server
// resolve packages from different node_modules trees.

/** Launch speed, units per second. */
export const FIREBALL_SPEED = 45;
/** A fireball that has hit nothing after this long fizzles out. */
export const FIREBALL_MAX_LIFE_S = 6;
/** How far one flies before that: 270 units. Fireballs have no weight, so the path is a straight line. */
export const FIREBALL_MAX_RANGE = FIREBALL_SPEED * FIREBALL_MAX_LIFE_S;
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
  out.y = origin.y + v0.y * t;
  out.z = origin.z + v0.z * t;
  return out;
}

/** Unit direction from `origin` to `target`, written into `out`. */
export function fireballLaunchDirection(origin: Vec3Like, target: Vec3Like, out: Vec3Like): Vec3Like {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const dz = target.z - origin.z;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) {
    out.x = 0;
    out.y = 0;
    out.z = 1;
    return out;
  }
  out.x = dx / len;
  out.y = dy / len;
  out.z = dz / len;
  return out;
}
