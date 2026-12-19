// What a shot (or a sight line) hits on the client, matching the server's
// PhysicsService.isPathOccluded so impact particles, tracers and aim-assist
// line-of-sight agree with where a shot really stops:
//   - tree trunks and other solid colliders block;
//   - canopies do NOT (userData.kind === 'canopy'; they are solid to stand on,
//     but the server ignores them for shots);
//   - the terrain blocks (cliffs, plateau edges), tested by marching the ray
//     against the shared height function exactly like the server does.

import { Raycaster, Vector3, type Object3D } from 'three';
import { terrainGradient, terrainRayDistance } from '../../shared/terrain';

export const CANOPY_KIND = 'canopy';

export const isCanopy = (object: Object3D): boolean => object.userData?.kind === CANOPY_KIND;

// Scratch lists so a shot does not allocate a fresh filtered array every time.
const scratchTargets: Object3D[] = [];

/** The obstacles a ray can be stopped by: everything except canopies. Valid until the next call. */
export function solidObstacles(obstacles: readonly (Object3D | null)[]): Object3D[] {
  scratchTargets.length = 0;
  for (const o of obstacles) {
    if (o && !isCanopy(o)) scratchTargets.push(o);
  }
  return scratchTargets;
}

export interface ShotHit {
  distance: number;
  point: Vector3;
  /** World-space surface normal at the hit. */
  normal: Vector3;
  /** The obstacle that was hit, or null for terrain. */
  object: Object3D | null;
}

const _grad = { x: 0, z: 0 };

/**
 * First thing the ray (origin, unit direction) hits within `far`, or null.
 * `raycaster` is only a scratch object; its `far` is overwritten.
 */
export function castShotRay(
  raycaster: Raycaster,
  origin: Vector3,
  direction: Vector3,
  obstacles: readonly (Object3D | null)[],
  far = Infinity,
): ShotHit | null {
  raycaster.set(origin, direction);
  raycaster.near = 0;
  raycaster.far = far;
  const hits = raycaster.intersectObjects(solidObstacles(obstacles), true);
  const obstacleHit = hits.length > 0 ? hits[0] : null;

  // Terrain only matters up to whatever the obstacles already stopped the ray at.
  const reach = obstacleHit ? obstacleHit.distance : Math.min(far, 2000);
  const terrainDistance = terrainRayDistance(
    origin.x, origin.y, origin.z,
    direction.x, direction.y, direction.z,
    reach,
  );

  if (terrainDistance < reach) {
    const point = new Vector3(
      origin.x + direction.x * terrainDistance,
      origin.y + direction.y * terrainDistance,
      origin.z + direction.z * terrainDistance,
    );
    terrainGradient(point.x, point.z, _grad, 0.75);
    const normal = new Vector3(-_grad.x, 1, -_grad.z).normalize();
    return { distance: terrainDistance, point, normal, object: null };
  }

  if (!obstacleHit) return null;
  const normal = obstacleHit.face
    ? obstacleHit.face.normal.clone().transformDirection(obstacleHit.object.matrixWorld)
    : new Vector3(0, 1, 0);
  return { distance: obstacleHit.distance, point: obstacleHit.point.clone(), normal, object: obstacleHit.object };
}

/** True if anything solid (terrain included, canopies excluded) lies on the ray within `far`. */
export function isRayBlocked(
  raycaster: Raycaster,
  origin: Vector3,
  direction: Vector3,
  obstacles: readonly (Object3D | null)[],
  far: number,
): boolean {
  return castShotRay(raycaster, origin, direction, obstacles, far) !== null;
}
