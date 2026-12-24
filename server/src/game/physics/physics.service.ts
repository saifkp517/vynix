import { sameTeam, type Team } from '../../../../shared/teams';
import { Injectable, Logger } from '@nestjs/common';
import { Vector3 } from 'three';
import { readFileSync } from 'fs';
import { join } from 'path';

import { PlayersService } from '../players/players.service';
import { TerrainService } from '../terrain/terrain.service';
import { PLAYER_HEIGHT } from '../players/players.types';
import {
  CANOPY_PLATE_RADIUS,
  CANOPY_PLATE_Y_OFFSET,
  CANOPY_PLATE_SCALE,
  TOP_CANOPY_RADIUS,
  TOP_CANOPY_Y_OFFSET,
  TOP_CANOPY_SCALE,
  TRUNK_COLLIDER_RADIUS,
  TRUNK_COLLIDER_HEIGHT,
  TRUNK_COLLIDER_RADIAL_SCALE,
} from '../../../../shared/treeConstants';
import { isGentleGround, isInsideMap, terrainRayDistance, MAX_TERRAIN_HEIGHT } from '../../../../shared/terrain';

type Grid = Map<string, Set<string>>;

/**
 * A solid box (a wall, a crate) in the world, given by its center, full
 * extents and rotation about Y. Nothing loads any yet; setBoxObstacles is the
 * entry point for when something does (and for tests).
 */
export interface BoxSpec {
  /** World-space center. */
  center: [number, number, number];
  /** Full extents along the box's own local axes: [width(x), height(y), depth(z)]. */
  size: [number, number, number];
  /** Rotation about the Y axis (three.js convention), radians. */
  rotationY: number;
}

/**
 * A box as a Y-rotated oriented box. The world->local rotation is precomputed
 * because a shot tests every box.
 */
interface BoxObstacle {
  center: Vector3;
  halfExtents: Vector3;
  rotationY: number;
  // cos/sin of -rotationY: applying them takes a world offset into the box's
  // local (unrotated, centered) frame.
  cos: number;
  sin: number;
}

interface CanopyObstacle {
  center: Vector3;
  // Half-extents along the canopy's own local axes (before rotation).
  halfExtents: Vector3;
  rotationY: number;
}

interface TrunkObstacle {
  // Ground-level (x, z) center; the cylinder is axis-aligned along Y, so
  // rotation doesn't affect it.
  center: Vector3;
  radius: number;
  // World-space Y range the cylinder occupies.
  bottomY: number;
  topY: number;
}

/**
 * Mirrors getCanopyYOffset() in Tree.tsx: `canopyHeightOffset` is baked into
 * POS.json by generateTreePos.ts's proximity-aware tiering (trees close
 * enough for their canopies to overlap get pushed onto different height
 * tiers), not derived from a tree's own fields — so the server just reads
 * the same baked value the client does, rather than recomputing it.
 */
function getCanopyYOffset(entry: { canopyHeightOffset?: number }): number {
  return CANOPY_PLATE_Y_OFFSET + (entry.canopyHeightOffset ?? 0);
}

interface PositionSnapshot {
  position: Vector3;
  time: number;
}

// How far back lag-compensated hit detection is allowed to rewind a target.
// Anything older than this is dropped from the buffer — no point keeping it,
// and it caps how far back a shot can ever be tested against.
const POSITION_HISTORY_MAX_AGE_MS = 400;

// Spacing of the terrain samples along one fireball step (see firstBlockerDistance).
const TERRAIN_SEGMENT_STEP = 0.75;

/** Someone rejoining their team lands at least this far from every enemy. */
const TEAM_RESPAWN_ENEMY_DISTANCE = 70;
/** Each team starts this far from the middle of the map. */
const TEAM_START_DISTANCE = 120;

@Injectable()
export class PhysicsService {
  private readonly logger = new Logger(PhysicsService.name);
  private readonly grid: Grid = new Map();
  // Per-player recent position history, used to rewind a target to where
  // they were at shot-time instead of testing against their current (later)
  // position — see getPositionAt / FireballService.
  private readonly positionHistory = new Map<string, PositionSnapshot[]>();
  // Bottom canopy plate and top crown: both block shots and sight again.
  private readonly canopies: CanopyObstacle[] = [];
  private readonly topCanopies: CanopyObstacle[] = [];
  private readonly trunks: TrunkObstacle[] = [];
  private readonly boxes: BoxObstacle[] = [];

  constructor(
    private readonly playersService: PlayersService,
    private readonly terrainService: TerrainService,
  ) {
    this.loadTrunks();
  }

  // ── Static world data (trees, boxes) ─────────────────────────────────────

  /**
   * Reads a file from the client's public/ folder (the single source of truth
   * for world data that the client renders and the server must agree with), or
   * returns null if it can't be found.
   *
   * process.cwd() only resolves correctly if the server is launched from
   * server/ (true for `npm run start:dev` there, not guaranteed for every
   * way this could be started — a monorepo script, a different working
   * directory, etc). __dirname is relative to this compiled/ts-node file
   * instead, which is stable regardless of launch cwd, but differs between
   * `ts-node` (runs from src/) and `nest build` (runs from dist/, which may
   * or may not preserve the src/ nesting depth). Trying all of them covers
   * every way this service actually gets started.
   */
  private readClientPublicFile(name: string): { raw: string; loadedFrom: string; tried: string[] } | { raw: null; tried: string[] } {
    const candidates = [
      join(process.cwd(), '..', 'client', 'public', name),
      join(__dirname, '../../../../client/public', name), // ts-node: src/game/physics
      join(__dirname, '../../../client/public', name), // nest build: dist/game/physics
      join(__dirname, '../../../../../../client/public', name), // nest build: dist/server/src/game/physics
    ];
    for (const candidate of candidates) {
      try {
        return { raw: readFileSync(candidate, 'utf-8'), loadedFrom: candidate, tried: candidates };
      } catch {
        // try the next candidate
      }
    }
    return { raw: null, tried: candidates };
  }

  /**
   * Reads the same POS.json the client renders from and builds a world-space
   * cylinder for every tree trunk, so shots and bot line-of-sight are blocked
   * by trunks, and world-space ellipsoids for both canopy layers, which block
   * shots and sight too.
   */
  private loadTrunks(): void {
    const file = this.readClientPublicFile('POS.json');
    if (file.raw === null) {
      this.logger.warn(
        `Could not find POS.json in any candidate location (tried: ${file.tried.join(', ')}). Trunks won't occlude shots or bot line-of-sight until this is fixed.`,
      );
      return;
    }

    try {
      const vegetation: {
        type: string;
        position: [number, number, number];
        rotation: number;
        scale: number;
        canopyHeightOffset?: number;
      }[] = JSON.parse(file.raw);

      for (const entry of vegetation) {
        if (entry.type !== 'tree') continue;

        const baseScale = entry.scale * 1.2;
        const groundHeight = this.terrainService.getHeight(entry.position[0], entry.position[2]);
        const halfExtents = new Vector3(
          CANOPY_PLATE_RADIUS * CANOPY_PLATE_SCALE[0] * baseScale,
          CANOPY_PLATE_RADIUS * CANOPY_PLATE_SCALE[1] * baseScale,
          CANOPY_PLATE_RADIUS * CANOPY_PLATE_SCALE[2] * baseScale,
        );
        const centerY = groundHeight + getCanopyYOffset(entry) * baseScale;

        this.canopies.push({
          center: new Vector3(entry.position[0], centerY, entry.position[2]),
          halfExtents,
          rotationY: entry.rotation,
        });

        const topHalfExtents = new Vector3(
          TOP_CANOPY_RADIUS * TOP_CANOPY_SCALE[0] * baseScale,
          TOP_CANOPY_RADIUS * TOP_CANOPY_SCALE[1] * baseScale,
          TOP_CANOPY_RADIUS * TOP_CANOPY_SCALE[2] * baseScale,
        );
        const topCenterY = groundHeight + TOP_CANOPY_Y_OFFSET * baseScale;

        this.topCanopies.push({
          center: new Vector3(entry.position[0], topCenterY, entry.position[2]),
          halfExtents: topHalfExtents,
          rotationY: entry.rotation,
        });

        const trunkRadius = TRUNK_COLLIDER_RADIUS * TRUNK_COLLIDER_RADIAL_SCALE * baseScale;
        const trunkHeight = TRUNK_COLLIDER_HEIGHT * baseScale;
        this.trunks.push({
          center: new Vector3(entry.position[0], 0, entry.position[2]),
          radius: trunkRadius,
          bottomY: groundHeight,
          topY: groundHeight + trunkHeight,
        });
      }

      this.logger.log(
        `Loaded ${this.canopies.length} canopy, ${this.topCanopies.length} top-canopy and ${this.trunks.length} trunk obstacles for occlusion from ${file.loadedFrom}`,
      );
    } catch (err) {
      // Non-fatal: worst case, trunks don't block shots/sightlines yet —
      // the rest of the server has no other dependency on this data.
      this.logger.warn(`Could not load trunk obstacles from POS.json: ${(err as Error).message}`);
    }
  }

  /** Replaces the box obstacle set (also the entry point for tests). */
  setBoxObstacles(boxes: readonly BoxSpec[]): void {
    this.boxes.length = 0;
    for (const box of boxes) {
      this.boxes.push({
        center: new Vector3(box.center[0], box.center[1], box.center[2]),
        halfExtents: new Vector3(box.size[0] / 2, box.size[1] / 2, box.size[2] / 2),
        rotationY: box.rotationY,
        cos: Math.cos(-box.rotationY),
        sin: Math.sin(-box.rotationY),
      });
    }
  }

  /**
   * Exact ray vs oriented box (Y rotation only). The ray is transformed into
   * the box's local frame, where the box is axis-aligned and centered on the
   * origin, then clipped against its three slabs. `rayDirection` is a unit
   * vector, so t is a world-space distance. Occluded if the ray enters the box
   * between the origin and `distance`; a ray that starts inside the box is not
   * counted (a shooter wedged into a box edge shouldn't have every shot vetoed).
   */
  private isRayOccludedByBox(rayOrigin: Vector3, rayDirection: Vector3, distance: number, box: BoxObstacle): boolean {
    return this.rayBoxEntry(rayOrigin, rayDirection, distance, box) !== null;
  }

  /** Distance along the ray at which it enters the box within `distance`, or null. */
  private rayBoxEntry(rayOrigin: Vector3, rayDirection: Vector3, distance: number, box: BoxObstacle): number | null {
    const rx = rayOrigin.x - box.center.x;
    const ry = rayOrigin.y - box.center.y;
    const rz = rayOrigin.z - box.center.z;
    const ox = rx * box.cos + rz * box.sin;
    const oy = ry;
    const oz = -rx * box.sin + rz * box.cos;
    const dx = rayDirection.x * box.cos + rayDirection.z * box.sin;
    const dy = rayDirection.y;
    const dz = -rayDirection.x * box.sin + rayDirection.z * box.cos;

    let tEnter = -Infinity;
    let tExit = Infinity;
    const slabs: [number, number, number][] = [
      [ox, dx, box.halfExtents.x],
      [oy, dy, box.halfExtents.y],
      [oz, dz, box.halfExtents.z],
    ];
    for (const [o, d, half] of slabs) {
      if (Math.abs(d) < 1e-12) {
        // Parallel to this slab: either inside it for the whole ray or never.
        if (Math.abs(o) > half) return null;
        continue;
      }
      let t0 = (-half - o) / d;
      let t1 = (half - o) / d;
      if (t0 > t1) [t0, t1] = [t1, t0];
      if (t0 > tEnter) tEnter = t0;
      if (t1 < tExit) tExit = t1;
      if (tEnter > tExit) return null;
    }

    return tEnter > 0 && tEnter < distance ? tEnter : null;
  }

  /** Ray vs a single canopy ellipsoid, accounting for its Y rotation. */
  private isRayOccludedByCanopy(
    rayOrigin: Vector3,
    rayDirection: Vector3,
    distance: number,
    canopy: CanopyObstacle,
  ): boolean {
    // Transform into the canopy's local (unrotated, centered) frame.
    const cos = Math.cos(-canopy.rotationY);
    const sin = Math.sin(-canopy.rotationY);

    const rel = rayOrigin.clone().sub(canopy.center);
    const localOrigin = new Vector3(rel.x * cos + rel.z * sin, rel.y, -rel.x * sin + rel.z * cos);
    const localDir = new Vector3(
      rayDirection.x * cos + rayDirection.z * sin,
      rayDirection.y,
      -rayDirection.x * sin + rayDirection.z * cos,
    );

    // Scale space so the ellipsoid becomes a unit sphere, then solve the
    // standard ray-sphere quadratic.
    const ox = localOrigin.x / canopy.halfExtents.x;
    const oy = localOrigin.y / canopy.halfExtents.y;
    const oz = localOrigin.z / canopy.halfExtents.z;
    const dx = localDir.x / canopy.halfExtents.x;
    const dy = localDir.y / canopy.halfExtents.y;
    const dz = localDir.z / canopy.halfExtents.z;

    const a = dx * dx + dy * dy + dz * dz;
    if (a === 0) return false;
    const b = 2 * (ox * dx + oy * dy + oz * dz);
    const c = ox * ox + oy * oy + oz * oz - 1;

    const discriminant = b * b - 4 * a * c;
    if (discriminant < 0) return false;

    const sqrtDisc = Math.sqrt(discriminant);
    const t0 = (-b - sqrtDisc) / (2 * a);
    const t1 = (-b + sqrtDisc) / (2 * a);

    // Occluded if the entry point of the ellipsoid lies strictly between the
    // ray's origin and the target, in "local" t (same units as rayDirection,
    // which is a unit vector, so t is a world-space distance).
    const tEntry = Math.min(t0, t1);
    return tEntry > 0 && tEntry < distance;
  }

  /** Distance along a unit ray to where it enters a canopy, or null (none, or starts inside). */
  private canopyEntry(rayOrigin: Vector3, rayDirection: Vector3, distance: number, canopy: CanopyObstacle): number | null {
    const cos = Math.cos(-canopy.rotationY);
    const sin = Math.sin(-canopy.rotationY);
    const rx = rayOrigin.x - canopy.center.x;
    const ry = rayOrigin.y - canopy.center.y;
    const rz = rayOrigin.z - canopy.center.z;
    const ox = (rx * cos + rz * sin) / canopy.halfExtents.x;
    const oy = ry / canopy.halfExtents.y;
    const oz = (-rx * sin + rz * cos) / canopy.halfExtents.z;
    const dx = (rayDirection.x * cos + rayDirection.z * sin) / canopy.halfExtents.x;
    const dy = rayDirection.y / canopy.halfExtents.y;
    const dz = (-rayDirection.x * sin + rayDirection.z * cos) / canopy.halfExtents.z;
    const a = dx * dx + dy * dy + dz * dz;
    if (a === 0) return null;
    const b = 2 * (ox * dx + oy * dy + oz * dz);
    const c = ox * ox + oy * oy + oz * oz - 1;
    if (c <= 0) return null; // starts inside: let it fly out
    const disc = b * b - 4 * a * c;
    if (disc < 0) return null;
    const t = (-b - Math.sqrt(disc)) / (2 * a);
    return t > 0 && t <= distance ? t : null;
  }

  private isCanopyNearRay(rayOrigin: Vector3, distance: number, canopy: CanopyObstacle): boolean {
    const maxReach = Math.max(canopy.halfExtents.x, canopy.halfExtents.z);
    const dx = canopy.center.x - rayOrigin.x;
    const dz = canopy.center.z - rayOrigin.z;
    return Math.sqrt(dx * dx + dz * dz) <= distance + maxReach;
  }

  /** Ray vs a single trunk, modeled as a vertical (Y-axis) cylinder. */
  private isRayOccludedByTrunk(
    rayOrigin: Vector3,
    rayDirection: Vector3,
    distance: number,
    trunk: TrunkObstacle,
  ): boolean {
    return this.rayTrunkEntry(rayOrigin, rayDirection, distance, trunk) !== null;
  }

  /** Distance along the ray at which it first touches the trunk within `distance`, or null. */
  private rayTrunkEntry(
    rayOrigin: Vector3,
    rayDirection: Vector3,
    distance: number,
    trunk: TrunkObstacle,
  ): number | null {
    // Solve the ray-vs-infinite-cylinder quadratic in the XZ plane, then
    // clip the resulting entry distance to both the cylinder's Y extent and
    // the [0, distance] segment actually being tested.
    const ox = rayOrigin.x - trunk.center.x;
    const oz = rayOrigin.z - trunk.center.z;
    const dx = rayDirection.x;
    const dz = rayDirection.z;

    const a = dx * dx + dz * dz;
    const b = 2 * (ox * dx + oz * dz);
    const c = ox * ox + oz * oz - trunk.radius * trunk.radius;

    // Range of distances over which the ray is inside the infinite cylinder.
    //
    // Both bounds matter. This used to collapse to
    // `Math.max(0, Math.min(t0, t1))`, which silently turned every trunk
    // *behind* the shooter into a blocker: for a trunk the ray only reaches
    // by extending backwards, both roots are negative, the clamp pulled that
    // to 0, and the code then read it as "the ray enters this trunk at the
    // shooter's own feet". The height test that followed compared against the
    // shooter's own Y — inside a trunk's ~48-unit span for any tree standing
    // on comparable ground — so it returned "blocked". Any one of the map's
    // hundreds of trees lining up with the backwards extension of the aim
    // vetoed the shot, with nothing whatsoever between shooter and target.
    // Keep both roots, and keep the sign.
    let tEnterCylinder: number;
    let tExitCylinder: number;
    if (a === 0) {
      // Ray travels straight up/down: inside the cylinder for its whole
      // length if its XZ origin falls within the radius, and never otherwise.
      if (c > 0) return null;
      tEnterCylinder = 0;
      tExitCylinder = Infinity;
    } else {
      const discriminant = b * b - 4 * a * c;
      if (discriminant < 0) return null;

      const sqrtDisc = Math.sqrt(discriminant);
      const t0 = (-b - sqrtDisc) / (2 * a);
      const t1 = (-b + sqrtDisc) / (2 * a);
      tEnterCylinder = Math.min(t0, t1);
      tExitCylinder = Math.max(t0, t1);
    }

    // Entirely behind the shooter, or beyond the point being tested.
    if (tExitCylinder <= 0) return null;
    if (tEnterCylinder >= distance) return null;

    // Range of distances over which the ray is within the trunk's height.
    let tEnterBand: number;
    let tExitBand: number;
    if (Math.abs(rayDirection.y) < 1e-9) {
      if (rayOrigin.y < trunk.bottomY || rayOrigin.y > trunk.topY) return null;
      tEnterBand = 0;
      tExitBand = Infinity;
    } else {
      const tTop = (trunk.topY - rayOrigin.y) / rayDirection.y;
      const tBottom = (trunk.bottomY - rayOrigin.y) / rayDirection.y;
      tEnterBand = Math.min(tTop, tBottom);
      tExitBand = Math.max(tTop, tBottom);
    }

    // Occluded only where all three overlap: inside the cylinder, within the
    // trunk's height, and on the stretch of ray actually being tested.
    const tEnter = Math.max(tEnterCylinder, tEnterBand, 0);
    const tExit = Math.min(tExitCylinder, tExitBand, distance);

    return tEnter <= tExit ? tEnter : null;
  }

  /**
   * True if terrain, a box obstacle, OR a trunk blocks the straight line from
   * `rayOrigin` to a point `distance` away along `rayDirection`. The single
   * check callers (shot resolution, bot line-of-sight) should use. Tree
   * canopies block too (the client's Gun/aim-assist raycasts match).
   * Cliffs and plateau edges are terrain, so they do block.
   */
  isPathOccluded(rayOrigin: Vector3, rayDirection: Vector3, distance: number): boolean {
    if (this.isRayOccludedByTerrain(rayOrigin, rayDirection, distance)) return true;

    for (const box of this.boxes) {
      if (this.isRayOccludedByBox(rayOrigin, rayDirection, distance, box)) return true;
    }

    for (const canopy of this.canopies) {
      if (!this.isCanopyNearRay(rayOrigin, distance, canopy)) continue;
      if (this.isRayOccludedByCanopy(rayOrigin, rayDirection, distance, canopy)) return true;
    }

    for (const topCanopy of this.topCanopies) {
      if (!this.isCanopyNearRay(rayOrigin, distance, topCanopy)) continue;
      if (this.isRayOccludedByCanopy(rayOrigin, rayDirection, distance, topCanopy)) return true;
    }

    for (const trunk of this.trunks) {
      if (this.isRayOccludedByTrunk(rayOrigin, rayDirection, distance, trunk)) return true;
    }

    return false;
  }

  /**
   * Distance along the segment (origin, unit direction, `length`) to the first
   * thing solid in the way: terrain (marched in TERRAIN_SEGMENT_STEP steps,
   * the end point included, so a short segment is never skipped), a trunk or a
   * box. Infinity if the segment is clear. Used by fireballs, which test one
   * short segment per tick and must never tunnel through a wall or a cliff.
   * Canopies are not solid here either (same rule as isPathOccluded).
   */
  firstBlockerDistance(origin: Vector3, direction: Vector3, length: number): number {
    let best = Infinity;

    // Terrain. The origin is ignored (a projectile that starts on a ledge is
    // above ground by definition); everything past it is tested.
    const endY = origin.y + direction.y * length;
    if (Math.min(origin.y, endY) <= MAX_TERRAIN_HEIGHT) {
      const height = (x: number, z: number) => this.terrainService.getHeight(x, z);
      let prevT = 0;
      const steps = Math.max(1, Math.ceil(length / TERRAIN_SEGMENT_STEP));
      for (let i = 1; i <= steps; i++) {
        const t = (length * i) / steps;
        const x = origin.x + direction.x * t;
        const z = origin.z + direction.z * t;
        if (origin.y + direction.y * t < height(x, z)) {
          let lo = prevT;
          let hi = t;
          for (let k = 0; k < 10; k++) {
            const mid = (lo + hi) / 2;
            if (origin.y + direction.y * mid < height(origin.x + direction.x * mid, origin.z + direction.z * mid)) hi = mid;
            else lo = mid;
          }
          best = hi;
          break;
        }
        prevT = t;
      }
    }

    // Trunks and boxes: exact entry distances. Trunks far from the segment are
    // skipped before the quadratic (there are hundreds of them).
    const mx = origin.x + direction.x * (length / 2);
    const mz = origin.z + direction.z * (length / 2);
    for (const trunk of this.trunks) {
      const reach = length / 2 + trunk.radius + 0.01;
      if (Math.abs(trunk.center.x - mx) > reach || Math.abs(trunk.center.z - mz) > reach) continue;
      const entry = this.rayTrunkEntry(origin, direction, Math.min(length, best), trunk);
      if (entry !== null && entry < best) best = entry;
    }
    for (const box of this.boxes) {
      const entry = this.rayBoxEntry(origin, direction, Math.min(length, best), box);
      if (entry !== null && entry < best) best = entry;
    }
    // Canopies: fireballs burst on the leaves (both layers).
    for (const list of [this.canopies, this.topCanopies]) {
      for (const canopy of list) {
        const reach = length / 2 + Math.max(canopy.halfExtents.x, canopy.halfExtents.z) + 0.01;
        if (Math.abs(canopy.center.x - mx) > reach || Math.abs(canopy.center.z - mz) > reach) continue;
        const entry = this.canopyEntry(origin, direction, Math.min(length, best), canopy);
        if (entry !== null && entry < best) best = entry;
      }
    }

    return best <= length ? best : Infinity;
  }

  // ── SHOT DIAGNOSTICS (disabled) ──
  // Reporting twin of isPathOccluded: same tests in the same order, but says
  // *what* blocked the path and *how far along* it, so a veto can be pinned on
  // cover right next to the shooter versus real cover out near the target.
  // Re-enable together with the shot-debug logging in CombatService.
  //
  // describeOcclusion(
  // rayOrigin: Vector3,
  // rayDirection: Vector3,
  // distance: number,
  // ): { blocked: boolean; by: string | null; at: number | null; detail?: unknown } {
  // const endY = rayOrigin.y + rayDirection.y * distance;
  // if (Math.min(rayOrigin.y, endY) <= MAX_TERRAIN_HEIGHT) {
  // for (let traveled = TERRAIN_SAMPLE_STEP; traveled < distance; traveled += TERRAIN_SAMPLE_STEP) {
  // const point = rayOrigin.clone().add(rayDirection.clone().multiplyScalar(traveled));
  // const groundHeight = this.terrainService.getHeight(point.x, point.z);
  //
  // if (point.y < groundHeight) {
  // return {
  // blocked: true,
  // by: 'terrain',
  // at: Math.round(traveled * 1000) / 1000,
  // detail: {
  // fractionOfPath: Math.round((traveled / distance) * 1000) / 1000,
  // pointY: Math.round(point.y * 1000) / 1000,
  // groundHeight: Math.round(groundHeight * 1000) / 1000,
  // belowGroundBy: Math.round((groundHeight - point.y) * 1000) / 1000,
  // },
  // };
  // }
  // }
  // }
  //
  // for (const trunk of this.trunks) {
  // if (this.isRayOccludedByTrunk(rayOrigin, rayDirection, distance, trunk)) {
  // return { blocked: true, by: 'trunk', at: null };
  // }
  // }
  //
  // return { blocked: false, by: null, at: null };
  // }

  // ── Bot obstacle avoidance ───────────────────────────────────────────────────

  /**
   * Pushes a ground-level point out of any trunk, in the XZ plane. Real
   * players get trunk collision from TreeColliders' contact resolution in
   * TPP.tsx — bots move server-side with no client collider, so movement here
   * has to run the same shape math or bots just walk straight through trunks.
   * Only resolves XZ: callers re-snap Y from terrain height right after (and
   * apply the cliff climb limit themselves, see BotsService).
   */
  resolveGroundObstacles(position: Vector3, radius: number): Vector3 {
    const resolved = position.clone();

    for (const trunk of this.trunks) {
      const dx = resolved.x - trunk.center.x;
      const dz = resolved.z - trunk.center.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      const minDist = trunk.radius + radius;
      if (dist >= minDist) continue;

      const nx = dist > 0 ? dx / dist : 1;
      const nz = dist > 0 ? dz / dist : 0;
      resolved.x = trunk.center.x + nx * minDist;
      resolved.z = trunk.center.z + nz * minDist;
    }

    return resolved;
  }

  // ── Grid ─────────────────────────────────────────────────────────────────────

  getCellKey(roomId: string, position: Vector3): string {
    const cellX = Math.floor(position.x / 100);
    const cellZ = Math.floor(position.z / 100);
    return `${roomId}:${cellX}_${cellZ}`;
  }

  getNearbyIds(roomId: string, playerId: string, cellKey: string): string[] {
    const parts = cellKey.split(':');
    const [xStr, zStr] = parts[parts.length - 1].split('_');
    const cx = parseInt(xStr);
    const cz = parseInt(zStr);

    const nearby = new Set<string>();

    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const cell = this.grid.get(`${roomId}:${cx + dx}_${cz + dz}`);
        if (cell) {
          for (const id of cell) nearby.add(id);
        }
      }
    }

    nearby.delete(playerId);
    return Array.from(nearby);
  }

  /**
   * Moves the socket to the cell at its new position and returns who is nearby
   * (excluding self) for broadcast, plus who just came into or went out of
   * range because of this move. Cells are namespaced by roomId so proximity
   * never leaks across rooms.
   */
  updatePlayerCell(
    roomId: string,
    playerId: string,
    position: Vector3,
  ): { nearby: string[]; entered: string[]; left: string[] } {
    const cellKey = this.getCellKey(roomId, position);
    const oldKey = this.cellOf(playerId);
    if (oldKey === cellKey) {
      return { nearby: this.getNearbyIds(roomId, playerId, cellKey), entered: [], left: [] };
    }

    // Nobody to compare with on a first placement in this room.
    const before = oldKey?.startsWith(`${roomId}:`) ? this.getNearbyIds(roomId, playerId, oldKey) : null;
    if (oldKey) this.dropFromCell(oldKey, playerId);
    if (!this.grid.has(cellKey)) this.grid.set(cellKey, new Set());
    this.grid.get(cellKey)!.add(playerId);

    const nearby = this.getNearbyIds(roomId, playerId, cellKey);
    return {
      nearby,
      entered: before ? nearby.filter((id) => !before.includes(id)) : [],
      left: before ? before.filter((id) => !nearby.includes(id)) : [],
    };
  }

  /** True if the two are close enough to be sent each other's movement. */
  areNearby(roomId: string, a: string, b: string): boolean {
    const key = this.cellOf(a);
    return !!key?.startsWith(`${roomId}:`) && this.getNearbyIds(roomId, a, key).includes(b);
  }

  private cellOf(playerId: string): string | undefined {
    for (const [key, set] of this.grid) if (set.has(playerId)) return key;
    return undefined;
  }

  private dropFromCell(key: string, playerId: string): void {
    const set = this.grid.get(key);
    set?.delete(playerId);
    if (set?.size === 0) this.grid.delete(key);
  }

  /** Drops a removed room's cells (bots never disconnect, so they'd stay). */
  clearRoom(roomId: string): void {
    for (const key of this.grid.keys()) if (key.startsWith(`${roomId}:`)) this.grid.delete(key);
  }

  removeFromGrid(playerId: string): void {
    this.clearPositionHistory(playerId);
    const key = this.cellOf(playerId);
    if (key) this.dropFromCell(key, playerId);
  }

  // ── Position history (lag compensation) ─────────────────────────────────────

  /** Records a position sample and trims anything older than the buffer needs. */
  recordPosition(playerId: string, position: Vector3, time: number = Date.now()): void {
    let history = this.positionHistory.get(playerId);
    if (!history) {
      history = [];
      this.positionHistory.set(playerId, history);
    }

    history.push({ position: position.clone(), time });

    const cutoff = time - POSITION_HISTORY_MAX_AGE_MS;
    while (history.length > 1 && history[0].time < cutoff) history.shift();
  }

  clearPositionHistory(playerId: string): void {
    this.positionHistory.delete(playerId);
  }

  /**
   * Returns the target's interpolated position at `time` (typically
   * `now - rewindMs`), for testing a shot against where they actually were
   * instead of where they are now. Falls back to the newest/oldest sample if
   * `time` falls outside the buffered range, and to `null` if nothing's
   * buffered yet (caller should fall back to the live position).
   */
  getPositionAt(playerId: string, time: number): Vector3 | null {
    const history = this.positionHistory.get(playerId);
    if (!history || history.length === 0) return null;

    if (time <= history[0].time) return history[0].position.clone();
    const last = history[history.length - 1];
    if (time >= last.time) return last.position.clone();

    for (let i = 1; i < history.length; i++) {
      const next = history[i];
      if (next.time < time) continue;

      const prev = history[i - 1];
      const span = next.time - prev.time;
      const t = span > 0 ? (time - prev.time) / span : 0;
      return prev.position.clone().lerp(next.position, t);
    }

    return last.position.clone();
  }

  /**
   * Average velocity (units per second) over the last `windowMs` of buffered
   * positions, or null if fewer than two samples cover a usable span. Players
   * only report their vertical velocity, so aim prediction (bots leading a
   * moving target) works from the position history instead.
   */
  getVelocityEstimate(playerId: string, windowMs: number): Vector3 | null {
    const history = this.positionHistory.get(playerId);
    if (!history || history.length < 2) return null;
    const last = history[history.length - 1];
    let first = history[0];
    for (const sample of history) {
      if (sample.time >= last.time - windowMs) {
        first = sample;
        break;
      }
    }
    const span = (last.time - first.time) / 1000;
    if (span < 0.02) return null;
    return last.position.clone().sub(first.position).divideScalar(span);
  }

  /** Is a canopy's top right under the feet of someone at eye level (x, y, z)? The client stands players on them. */
  isOnCanopy(x: number, y: number, z: number, tolerance: number): boolean {
    const feet = y - PLAYER_HEIGHT;
    for (const list of [this.canopies, this.topCanopies]) {
      for (const { center, halfExtents } of list) {
        if (feet > center.y + halfExtents.y + tolerance || feet < center.y - tolerance) continue;
        // As deep as they are wide, so their rotation doesn't matter.
        const out = Math.hypot(x - center.x, z - center.z) / halfExtents.x;
        if (out > 1 + tolerance / halfExtents.x) continue; // a body has a width of its own
        const top = center.y + halfExtents.y * Math.sqrt(Math.max(0, 1 - out * out));
        if (Math.abs(feet - top) <= tolerance) return true;
      }
    }
    return false;
  }

  // ── Spawn ─────────────────────────────────────────────────────────────────────

  // Spawns are drawn from this square around the origin.
  private static readonly SPAWN_HALF_EXTENT = 100;

  /**
   * A random point on a plateau or a trough floor: gentle ground all around
   * (see isGentleGround), never on a cliff face or at a cliff foot. Falls back
   * to widening the search, then to the map center's nearest gentle point.
   */
  randomSpawnPoint(): Vector3 {
    for (let attempt = 0; attempt < 400; attempt++) {
      // Widen the square once the first 100 attempts fail, so a spawn is always found.
      const extent = PhysicsService.SPAWN_HALF_EXTENT * (1 + Math.floor(attempt / 100));
      const x = (Math.random() * 2 - 1) * extent;
      const z = (Math.random() * 2 - 1) * extent;
      if (isInsideMap(x, z) && isGentleGround(x, z, 4)) return this.groundPoint(x, z);
    }
    return this.groundPoint(0, 0);
  }

  /**
   * Where a real player comes back. With teammates alive: beside one of them,
   * away from every enemy. Otherwise 100 to 200 units from some other player
   * and at least 100 from all of them.
   */
  getRespawnPosition(roomId: string, playerId: string, team?: Team): Vector3 {
    const players = this.playersService.getAllPlayersFromRoom(roomId);
    const others = Object.entries(players)
      .filter(([id, p]) => id !== playerId && !p.isDead)
      .map(([, p]) => p);
    const mates = others.filter((p) => sameTeam(team, p.team)).map((p) => p.position);
    const enemies = others.filter((p) => !sameTeam(team, p.team)).map((p) => p.position);

    return (
      this.spawnNear(mates, 8, 35, enemies, TEAM_RESPAWN_ENEMY_DISTANCE) ??
      this.spawnNear(enemies, 100, 200, enemies, 100) ??
      this.getSpawnPosition(roomId)
    );
  }

  /**
   * Starting places for a match in teams: one side of the map each, around a
   * point TEAM_START_DISTANCE from the middle, in a random direction.
   */
  teamStartPositions(teams: Team[]): Vector3[] {
    const angle = Math.random() * Math.PI * 2;
    const taken: Vector3[] = [];
    return teams.map((team) => {
      const side = team === 'blue' ? 1 : -1;
      const base = new Vector3(
        Math.cos(angle) * TEAM_START_DISTANCE * side,
        0,
        Math.sin(angle) * TEAM_START_DISTANCE * side,
      );
      // Preferably not on top of a teammate.
      const spot =
        this.spawnNear([base], 0, 30, taken, 4) ?? this.spawnNear([base], 0, 70, [], 0) ?? this.randomSpawnPoint();
      taken.push(spot);
      return spot;
    });
  }

  /** Gentle ground `min` to `max` units from one of `bases` and `clearance` from all of `avoid`, or null. */
  private spawnNear(bases: Vector3[], min: number, max: number, avoid: Vector3[], clearance: number): Vector3 | null {
    if (!bases.length) return null;
    for (let attempt = 0; attempt < 200; attempt++) {
      const base = bases[Math.floor(Math.random() * bases.length)];
      const angle = Math.random() * Math.PI * 2;
      const distance = min + Math.random() * (max - min);
      const x = base.x + Math.cos(angle) * distance;
      const z = base.z + Math.sin(angle) * distance;
      if (!isInsideMap(x, z) || !isGentleGround(x, z, 4)) continue;
      if (avoid.every((p) => Math.hypot(p.x - x, p.z - z) >= clearance)) return this.groundPoint(x, z);
    }
    return null;
  }

  /** Eye-level position standing on the ground at (x, z). */
  private groundPoint(x: number, z: number): Vector3 {
    return new Vector3(x, this.terrainService.getHeight(x, z) + PLAYER_HEIGHT, z);
  }

  private distance3D(a: Vector3, b: Vector3): number {
    return Math.sqrt(
      (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2,
    );
  }

  getSpawnPosition(roomId: string): Vector3 {
    const roomPlayers = this.playersService.getAllPlayersFromRoom(roomId);
    const playerList = Object.values(roomPlayers);

    // Widened from 50 — at 50 a full room (up to ~20 bots+players in the
    // 200x200 map) packed tightly enough that spawns/respawns often landed
    // bots right next to each other, so idle bots would immediately lock
    // onto the nearest bot instead of drifting toward the player.
    const MIN_DISTANCE = 70;
    const MAX_ATTEMPTS = 50;

    // No spot that far off in a crowded arena: the farthest one tried.
    let best: Vector3 | null = null;
    let bestDistance = -1;
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const candidate = this.randomSpawnPoint();
      const nearest = Math.min(...playerList.map((p) => this.distance3D(candidate, p.position)));
      if (nearest >= MIN_DISTANCE) return candidate;
      if (nearest > bestDistance) [best, bestDistance] = [candidate, nearest];
    }
    return best!;
  }

  // ── Raycasting ────────────────────────────────────────────────────────────────

  rayIntersectsSphere(
    rayOrigin: Vector3,
    rayDirection: Vector3,
    sphereCenter: Vector3,
    sphereRadius: number,
  ): { hit: boolean; distance: number } {
    if (!rayOrigin || !rayDirection || !sphereCenter) {
      return { hit: false, distance: Infinity };
    }

    const toCenter = new Vector3().subVectors(sphereCenter, rayOrigin);
    const projectionLength = toCenter.dot(rayDirection);

    if (projectionLength < 0) return { hit: false, distance: Infinity };

    const closestPoint = rayOrigin
      .clone()
      .add(rayDirection.clone().multiplyScalar(projectionLength));

    const distanceToCenter = closestPoint.distanceTo(sphereCenter);

    return {
      hit: distanceToCenter <= sphereRadius,
      // Along-ray distance to the closest approach, not the perpendicular
      // miss distance — callers (e.g. terrain occlusion) walk the ray by
      // this length, so it must be a travel distance, not distanceToCenter.
      distance: projectionLength,
    };
  }

  /**
   * Ray vs a vertical (Y-axis) capsule centered on `center`: a flat-capped
   * cylinder of `xzRadius` in the XZ plane, extended `yHalfHeight` above and
   * below center. Used for the player hitbox instead of a sphere so the
   * generous PLAYER_HITBOX_RADIUS forgiveness only applies vertically —
   * aiming left/right still has to be accurate to PLAYER_RADIUS, only aiming
   * up/down (a harder judgment in third-person) gets the wide tolerance.
   * Mirrors the trunk cylinder math in isRayOccludedByTrunk.
   */
  rayIntersectsVerticalCapsule(
    rayOrigin: Vector3,
    rayDirection: Vector3,
    center: Vector3,
    xzRadius: number,
    yHalfHeight: number,
  ): { hit: boolean; distance: number } {
    if (!rayOrigin || !rayDirection || !center) {
      return { hit: false, distance: Infinity };
    }

    const ox = rayOrigin.x - center.x;
    const oz = rayOrigin.z - center.z;
    const dx = rayDirection.x;
    const dz = rayDirection.z;

    const a = dx * dx + dz * dz;
    const b = 2 * (ox * dx + oz * dz);
    const c = ox * ox + oz * oz - xzRadius * xzRadius;

    // The ray is inside the capsule only where it is simultaneously inside the
    // infinite cylinder AND between the capsule's top and bottom. Each of those
    // is a range of distances along the ray; the shot connects iff the two
    // ranges overlap.
    //
    // This used to test the height at a single point — where the ray enters the
    // cylinder — which silently dropped most genuine hits. In third person the
    // camera sits several units above the body, so shots descend: a ray on a
    // true collision course enters the cylinder *above the target's head* and
    // only drops into the body further along. Sampling the entry point alone
    // rejected it before it ever got there, so only near-perfectly-centred
    // shots (whose entry point happens to land inside the height band) ever
    // registered. Do not reduce this back to a point test.
    let tCylinderEnter: number;
    let tCylinderExit: number;
    if (a === 0) {
      // Ray travels straight up/down: inside the cylinder for its whole length
      // if its XZ origin falls within the radius, and never otherwise.
      if (c > 0) return { hit: false, distance: Infinity };
      tCylinderEnter = 0;
      tCylinderExit = Infinity;
    } else {
      const discriminant = b * b - 4 * a * c;
      if (discriminant < 0) return { hit: false, distance: Infinity };

      const sqrtDisc = Math.sqrt(discriminant);
      tCylinderEnter = (-b - sqrtDisc) / (2 * a);
      tCylinderExit = (-b + sqrtDisc) / (2 * a);
      if (tCylinderEnter > tCylinderExit) {
        [tCylinderEnter, tCylinderExit] = [tCylinderExit, tCylinderEnter];
      }
    }

    const top = center.y + yHalfHeight;
    const bottom = center.y - yHalfHeight;

    let tBandEnter: number;
    let tBandExit: number;
    if (Math.abs(rayDirection.y) < 1e-9) {
      // Perfectly level ray: either it sits in the height band for its whole
      // length or it never does, so there is no crossing to solve for.
      if (rayOrigin.y < bottom || rayOrigin.y > top) {
        return { hit: false, distance: Infinity };
      }
      tBandEnter = 0;
      tBandExit = Infinity;
    } else {
      tBandEnter = (top - rayOrigin.y) / rayDirection.y;
      tBandExit = (bottom - rayOrigin.y) / rayDirection.y;
      if (tBandEnter > tBandExit) {
        [tBandEnter, tBandExit] = [tBandExit, tBandEnter];
      }
    }

    // Clamped at 0 so geometry behind the shooter never counts as a hit.
    const tEnter = Math.max(tCylinderEnter, tBandEnter, 0);
    const tExit = Math.min(tCylinderExit, tBandExit);

    if (tEnter > tExit) return { hit: false, distance: Infinity };

    return { hit: true, distance: tEnter };
  }

  /**
   * True if the ground sits between the shooter and the point being tested:
   * a cliff, a plateau edge, a hill. Marches the ray every TERRAIN_RAY_STEP
   * units against the shared height function and bisects the crossing (see
   * terrainRayDistance); Gun.tsx and aimAssist.ts run the very same test.
   */
  isRayOccludedByTerrain(
    rayOrigin: Vector3,
    rayDirection: Vector3,
    distance: number,
  ): boolean {
    return (
      terrainRayDistance(
        rayOrigin.x, rayOrigin.y, rayOrigin.z,
        rayDirection.x, rayDirection.y, rayDirection.z,
        distance,
        undefined,
        (x, z) => this.terrainService.getHeight(x, z),
      ) < distance
    );
  }
}
