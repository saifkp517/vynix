// The local cast: aims exactly like the old gun did (a ray from the camera
// through the crosshair, stopped by trunks and terrain, canopies ignored), then
// launches from the wizard's orb toward the point that ray reached. Spawns the
// predicted fireball immediately and tells the server.
import { Raycaster, Vector3, type Camera, type Object3D } from 'three';

import { castShotRay } from '@/lib/shotRay';
import { emitCastFireball } from '@/lib/arenaEmit';
import { spendMana } from '@/lib/mana';
import { newClientId, spawnLocalFireball, startCastCooldown } from '@/lib/fireballs';
import { FIREBALL_MANA_COST } from '../../../../shared/mana';
import { FIREBALL_MAX_RANGE, FIREBALL_SPEED, fireballLaunchDirection } from '../../../../shared/fireball';

/** How far the aim ray looks for something to hit before aiming at empty sky. */
const AIM_RANGE = 200;
/** Aim points closer to the orb than this (or behind it) fall back to the camera direction. */
const MIN_AIM_DISTANCE = 2;

const raycaster = new Raycaster();
const _dir = new Vector3();
const _target = new Vector3();
const _toTarget = new Vector3();
const _launch = { x: 0, y: 0, z: 0 };
const _velocity = { x: 0, y: 0, z: 0 };

/** Casts one fireball from `orb`. The caller has already checked the cooldown, mana, shield and death. */
export function castFireball(
  camera: Camera,
  obstacles: readonly (Object3D | null)[],
  orb: Vector3,
  myId: string,
) {
  camera.getWorldDirection(_dir).normalize();
  const hit = castShotRay(raycaster, camera.position, _dir, obstacles, AIM_RANGE);
  if (hit) _target.copy(hit.point);
  else _target.copy(camera.position).addScaledVector(_dir, AIM_RANGE);

  // A target behind or on top of the orb (a wall right behind the wizard's
  // shoulder) would send the fireball backwards: shoot straight ahead instead.
  _toTarget.copy(_target).sub(orb);
  if (_toTarget.length() < MIN_AIM_DISTANCE || _toTarget.dot(_dir) <= 0) {
    _target.copy(orb).addScaledVector(_dir, AIM_RANGE);
  }

  if (hit && _toTarget.length() < FIREBALL_MAX_RANGE * 0.8) {
    // Something within reach under the crosshair: lift the aim so the arc lands on it.
    fireballLaunchDirection(orb, _target, _launch);
  } else {
    // Sky or far away: throw along the camera direction and let gravity arc it,
    // so aiming higher lobs the fireball farther.
    _launch.x = _dir.x;
    _launch.y = _dir.y;
    _launch.z = _dir.z;
  }
  _velocity.x = _launch.x * FIREBALL_SPEED;
  _velocity.y = _launch.y * FIREBALL_SPEED;
  _velocity.z = _launch.z * FIREBALL_SPEED;

  const clientId = newClientId();
  spawnLocalFireball(clientId, myId, orb, _velocity);
  startCastCooldown();
  spendMana(FIREBALL_MANA_COST);
  emitCastFireball(orb, _launch, clientId);
}
