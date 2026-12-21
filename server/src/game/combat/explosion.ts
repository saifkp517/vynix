// Fireball explosion rules, as pure functions so they can be tested without a
// room, Redis or sockets. CombatService.resolveExplosion applies them.

import { Vector3 } from 'three';
import { EXPLOSION_RADIUS } from '../../../../shared/fireball';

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

/** 1 at the centre, 0 at (and beyond) the edge. */
function falloff(distance: number): number {
  if (distance >= EXPLOSION_RADIUS) return 0;
  return 1 - Math.max(0, distance) / EXPLOSION_RADIUS;
}

/**
 * Splash damage at `distance` from the blast centre: from EXPLOSION_DAMAGE_CENTER
 * steeply down to EXPLOSION_DAMAGE_EDGE, and nothing outside the radius. (A direct
 * hit does DIRECT_HIT_DAMAGE instead.)
 */
export function explosionDamage(distance: number): number {
  if (distance > EXPLOSION_RADIUS) return 0;
  const f = falloff(distance) ** SPLASH_STEEPNESS;
  return EXPLOSION_DAMAGE_EDGE + (EXPLOSION_DAMAGE_CENTER - EXPLOSION_DAMAGE_EDGE) * f;
}

/** Knockback speed at `distance` from the blast centre, in a straight line from centre to edge. */
export function knockbackMagnitude(distance: number): number {
  if (distance > EXPLOSION_RADIUS) return 0;
  const f = falloff(distance);
  return KNOCKBACK_EDGE + (KNOCKBACK_CENTER - KNOCKBACK_EDGE) * f;
}

/**
 * The push a blast at `center` gives a body at `target`: away from the centre,
 * tilted upward, with the magnitude from knockbackMagnitude. A body sitting
 * exactly on the centre is thrown straight up.
 */
export function knockbackImpulse(center: Vector3, target: Vector3, radiusScale = 1): Vector3 {
  const distance = center.distanceTo(target) / radiusScale;
  const dir = target.clone().sub(center);
  if (dir.lengthSq() < 1e-8) dir.set(0, 1, 0);
  dir.y += KNOCKBACK_UP_TILT;
  dir.normalize();
  return dir.multiplyScalar(knockbackMagnitude(distance));
}
