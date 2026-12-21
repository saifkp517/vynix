// The distance bonus, the same for both roles: a stomper's damage is multiplied by
// how far the slam dropped, a wizard's blast radius by how far the fireball flew.
//
// Self-contained (no imports), like shared/levels.ts.

/** +1x per this many units covered... */
export const DISTANCE_PER_POWER = 30;
/** ...up to this, reached 90 units out. */
export const MAX_DISTANCE_POWER = 4;

/** Multiplier for an attack that covered `distance` units; 1 at no distance. */
export function distancePower(distance: number): number {
  return Math.min(MAX_DISTANCE_POWER, 1 + Math.max(0, distance) / DISTANCE_PER_POWER);
}

/** The other side of a wizard's range: a fireball does this much of its damage point-blank... */
export const FIREBALL_DAMAGE_NEAR = 1.5;
/** ...falling in a straight line to this where its blast is widest (MAX_DISTANCE_POWER). */
export const FIREBALL_DAMAGE_FAR = 0.5;

/** Damage multiplier for a fireball that flew `distance` units: small and strong up close, wide and weak from afar. */
export function fireballDamagePower(distance: number): number {
  const far = (distancePower(distance) - 1) / (MAX_DISTANCE_POWER - 1);
  return FIREBALL_DAMAGE_NEAR + (FIREBALL_DAMAGE_FAR - FIREBALL_DAMAGE_NEAR) * far;
}
