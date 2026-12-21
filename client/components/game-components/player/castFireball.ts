// The local cast: aims exactly like the old gun did (a ray from the camera
// through the crosshair, stopped by trunks and terrain, canopies ignored), then
// launches from the wizard's orb straight at the point that ray reached, or at
// the opponent it passes through on the way. Spawns the predicted fireball immediately and tells the server.
import { Raycaster, Vector3, type Camera, type Object3D } from 'three';

import { aimTargets } from '@/lib/aimAssist';
import { PLAYER_HITBOX_Y_OFFSET, PLAYER_RADIUS } from '@/types/types';
import { castShotRay } from '@/lib/shotRay';
import { emitCastFireball } from '@/lib/arenaEmit';
import { spendMana } from '@/lib/mana';
import { newClientId, spawnLocalFireball, startCastCooldown } from '@/lib/fireballs';
import { FIREBALL_MANA_COST } from '../../../../shared/mana';
import { FIREBALL_MAX_RANGE, FIREBALL_SPEED, fireballLaunchDirection } from '../../../../shared/fireball';

/** How far the aim ray looks for something to hit before aiming at empty sky. */
const AIM_RANGE = FIREBALL_MAX_RANGE;
/** Aim points closer to the orb than this (or behind it) fall back to the camera direction. */
const MIN_AIM_DISTANCE = 2;

const raycaster = new Raycaster();
const _dir = new Vector3();
const _target = new Vector3();
const _toTarget = new Vector3();
const _body = new Vector3();
const _launch = { x: 0, y: 0, z: 0 };
const _velocity = { x: 0, y: 0, z: 0 };

/**
 * The nearest opponent the aim ray passes through: writes their body's centre
 * into `out` and returns how far it is, else Infinity. The orb sits beside and
 * below the camera, so a shot sent at the scenery behind a distant player would
 * fly past them.
 */
function opponentUnderAim(from: Vector3, dir: Vector3, out: Vector3): number {
  let nearest = Infinity;
  for (const { position } of aimTargets.values()) {
    _body.set(position.x, position.y - PLAYER_HITBOX_Y_OFFSET, position.z).sub(from);
    const along = _body.dot(dir);
    if (along <= 0 || along >= nearest) continue;
    if (_body.lengthSq() - along * along <= PLAYER_RADIUS * PLAYER_RADIUS) {
      nearest = along;
      out.copy(_body).add(from);
    }
  }
  return nearest;
}

/** Casts one fireball from `orb`. The caller has already checked the cooldown, mana, shield and death. */
export function castFireball(
  camera: Camera,
  obstacles: readonly (Object3D | null)[],
  orb: Vector3,
  myId: string,
) {
  camera.getWorldDirection(_dir).normalize();
  const hit = castShotRay(raycaster, camera.position, _dir, obstacles, AIM_RANGE);
  const sceneryDistance = hit ? hit.distance : AIM_RANGE;
  if (opponentUnderAim(camera.position, _dir, _target) >= sceneryDistance) {
    _target.copy(camera.position).addScaledVector(_dir, sceneryDistance);
  }

  // A target behind or on top of the orb (a wall right behind the wizard's
  // shoulder) would send the fireball backwards: shoot straight ahead instead.
  _toTarget.copy(_target).sub(orb);
  if (_toTarget.length() < MIN_AIM_DISTANCE || _toTarget.dot(_dir) <= 0) {
    _target.copy(orb).addScaledVector(_dir, AIM_RANGE);
  }

  fireballLaunchDirection(orb, _target, _launch);
  _velocity.x = _launch.x * FIREBALL_SPEED;
  _velocity.y = _launch.y * FIREBALL_SPEED;
  _velocity.z = _launch.z * FIREBALL_SPEED;

  const clientId = newClientId();
  spawnLocalFireball(clientId, myId, orb, _velocity);
  startCastCooldown();
  spendMana(FIREBALL_MANA_COST);
  emitCastFireball(orb, _launch, clientId);
}
