// Fireball explosion rules, as pure functions so they can be tested without a
// room, Redis or sockets. CombatService.resolveExplosion applies them.

import { Vector3 } from 'three';
import { EXPLOSION_RADIUS } from '../../../../shared/fireball';

/** Damage to a player standing at the blast centre. */
export const EXPLOSION_DAMAGE_CENTER = 35;
/** Damage at the very edge of the blast (EXPLOSION_RADIUS away). */
export const EXPLOSION_DAMAGE_EDGE = 10;
/** Extra damage to the player the fireball struck directly. */
export const EXPLOSION_DIRECT_HIT_BONUS = 10;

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
 * Splash damage at `distance` from the blast centre: linear from
 * EXPLOSION_DAMAGE_CENTER down to EXPLOSION_DAMAGE_EDGE, and nothing outside
 * the radius. (The direct-hit bonus is added by the caller.)
 */
export function explosionDamage(distance: number): number {
  if (distance > EXPLOSION_RADIUS) return 0;
  const f = falloff(distance);
  return EXPLOSION_DAMAGE_EDGE + (EXPLOSION_DAMAGE_CENTER - EXPLOSION_DAMAGE_EDGE) * f;
}

/** Knockback speed at `distance` from the blast centre, same linear falloff. */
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
