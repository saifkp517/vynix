// The distance bonus, the same for both attacks: a slam's damage is multiplied by
// how far it dropped, a fireball's blast radius by how far it flew.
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
