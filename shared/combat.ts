// Blast damage, knockback and the shield's arc, shared by the server (the rules
// of a match) and the client (the tutorial, which runs them without a server).
//
// Self-contained (no imports), like shared/levels.ts.

/** A player's position is at eye level; the middle of their body is this far below it. */
export const PLAYER_HITBOX_Y_OFFSET = 1.5;

/** Damage to the player the fireball struck, from any distance: a kill from full health, the reward for aiming well. */
export const DIRECT_HIT_DAMAGE = 100;
/** Splash damage to a player the fireball missed, right at the blast centre... */
export const EXPLOSION_DAMAGE_CENTER = 30;
/** ...and at the very edge of the blast (EXPLOSION_RADIUS away). */
export const EXPLOSION_DAMAGE_EDGE = 1;
/** How steeply splash drops in between (1 would be a straight line): halfway out only an eighth is left. */
const SPLASH_STEEPNESS = 3;

/** Knockback impulse (units per second added to the target's velocity) at the centre... */
export const KNOCKBACK_CENTER = 25;
/** ...and at the edge of the blast. */
export const KNOCKBACK_EDGE = 8;
/** Added to the push direction's y before normalising, so blasts lift as well as shove. */
export const KNOCKBACK_UP_TILT = 0.5;

// A shield covers a dome in front of where the player aims, up and down included.
const SHIELD_HALF_ARC_RAD = Math.PI / 3; // 120° across, every way
const SHIELD_MIN_DOT = Math.cos(SHIELD_HALF_ARC_RAD);

interface Point {
  x: number;
  y: number;
  z: number;
}

/** 1 at the centre, 0 at (and beyond) a blast's edge, `radius` away. */
function falloff(distance: number, radius: number): number {
  if (distance >= radius) return 0;
  return 1 - Math.max(0, distance) / radius;
}

/**
 * Splash damage at `distance` from the centre of a blast of `radius`: from
 * EXPLOSION_DAMAGE_CENTER steeply down to EXPLOSION_DAMAGE_EDGE, and nothing
 * outside it. (A direct hit does DIRECT_HIT_DAMAGE instead.)
 */
export function splashDamage(distance: number, radius: number): number {
  if (distance > radius) return 0;
  const f = falloff(distance, radius) ** SPLASH_STEEPNESS;
  return EXPLOSION_DAMAGE_EDGE + (EXPLOSION_DAMAGE_CENTER - EXPLOSION_DAMAGE_EDGE) * f;
}

/** Knockback speed at `distance` from the blast centre, in a straight line from centre to edge. */
export function knockbackSpeed(distance: number, radius: number): number {
  if (distance > radius) return 0;
  return KNOCKBACK_EDGE + (KNOCKBACK_CENTER - KNOCKBACK_EDGE) * falloff(distance, radius);
}

/**
 * The push a blast at `center` gives a body at `target`: away from the centre,
 * tilted upward, with the speed from knockbackSpeed. A body sitting exactly on
 * the centre is thrown straight up. `radiusScale` is how much bigger than
 * normal the blast is.
 */
export function knockbackVector(center: Point, target: Point, radius: number, radiusScale = 1): Point {
  let x = target.x - center.x;
  let y = target.y - center.y;
  let z = target.z - center.z;
  const lengthSq = x * x + y * y + z * z;
  const distance = Math.sqrt(lengthSq) / radiusScale;
  if (lengthSq < 1e-8) {
    x = 0;
    y = 1;
    z = 0;
  }
  y += KNOCKBACK_UP_TILT;
  const unit = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
  const speed = knockbackSpeed(distance, radius);
  return { x: x * unit * speed, y: y * unit * speed, z: z * unit * speed };
}

/**
 * Whether a blast (or shot) from `shotOrigin` hits the front of a shield held by a
 * player at `targetPos` (eye level) facing `facing`. Measured in 3D from the body's
 * centre: a level shield doesn't stop a blast from overhead, aiming up at it does.
 */
export function shieldBlocks(targetPos: Point, facing: Point, shotOrigin: Point): boolean {
  const tx = shotOrigin.x - targetPos.x;
  const ty = shotOrigin.y - (targetPos.y - PLAYER_HITBOX_Y_OFFSET);
  const tz = shotOrigin.z - targetPos.z;
  const fLen = Math.sqrt(facing.x * facing.x + facing.y * facing.y + facing.z * facing.z);
  const tLen = Math.hypot(tx, ty, tz);
  if (fLen < 1e-6 || tLen < 1e-6) return true; // no usable direction — give the shield the benefit
  return (facing.x * tx + facing.y * ty + facing.z * tz) / (fLen * tLen) >= SHIELD_MIN_DOT;
}

/** From a death until the server brings the player back. */
export const RESPAWN_DELAY_MS = 5000;
