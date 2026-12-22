// Fireball explosion rules, as pure functions so they can be tested without a
// room, Redis or sockets. CombatService.resolveExplosion applies them. The rules
// themselves are in shared/combat.ts, which the client's tutorial uses too.

import { Vector3 } from 'three';
import { EXPLOSION_RADIUS } from '../../../../shared/fireball';
import { knockbackSpeed, knockbackVector, splashDamage } from '../../../../shared/combat';

export {
  DIRECT_HIT_DAMAGE,
  EXPLOSION_DAMAGE_CENTER,
  EXPLOSION_DAMAGE_EDGE,
  KNOCKBACK_CENTER,
  KNOCKBACK_EDGE,
  KNOCKBACK_UP_TILT,
} from '../../../../shared/combat';

/** Splash damage at `distance` from the centre of a normal-size blast. */
export function explosionDamage(distance: number): number {
  return splashDamage(distance, EXPLOSION_RADIUS);
}

/** Knockback speed at `distance` from the centre of a normal-size blast. */
export function knockbackMagnitude(distance: number): number {
  return knockbackSpeed(distance, EXPLOSION_RADIUS);
}

/** The push a blast at `center` gives a body at `target` (see knockbackVector). */
export function knockbackImpulse(center: Vector3, target: Vector3, radiusScale = 1): Vector3 {
  const { x, y, z } = knockbackVector(center, target, EXPLOSION_RADIUS, radiusScale);
  return new Vector3(x, y, z);
}
