import { Injectable, Logger } from '@nestjs/common';
import { Vector3 } from 'three';
import { readFileSync } from 'fs';
import { join } from 'path';

import { PlayersService } from '../players/players.service';
import { TerrainService, MAX_TERRAIN_HEIGHT } from '../terrain/terrain.service';
import {
  TRUNK_COLLIDER_RADIUS,
  TRUNK_COLLIDER_HEIGHT,
  TRUNK_COLLIDER_RADIAL_SCALE,
} from '../../../../shared/treeConstants';
import { Compound, CompoundBox, CompoundsFile, insideBounds } from '../../../../shared/compounds';

type Grid = Map<string, Set<string>>;

/**
 * A compound box (wall or crate) as a Y-rotated oriented box. The world->local
 * rotation is precomputed because a shot tests every box in the compounds near
 * its path.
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

interface CompoundObstacle {
  compound: Compound;
  boxes: BoxObstacle[];
  // World-space AABB around every box, used to skip the whole compound for
  // shots that never come near it.
  min: Vector3;
  max: Vector3;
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

// Step size for walking a shot's ray to check whether terrain occludes it.
// Small enough to catch ridgelines, large enough to stay cheap per shot.
const TERRAIN_SAMPLE_STEP = 2;

interface PositionSnapshot {
  position: Vector3;
  time: number;
}

// How far back lag-compensated hit detection is allowed to rewind a target.
// Anything older than this is dropped from the buffer — no point keeping it,
// and it caps how far back a shot can ever be tested against.
const POSITION_HISTORY_MAX_AGE_MS = 400;

@Injectable()
export class PhysicsService {
  private readonly logger = new Logger(PhysicsService.name);
  private readonly grid: Grid = new Map();
  // Per-player recent position history, used to rewind a target to where
  // they were at shot-time instead of testing against their current (later)
  // position — see getPositionAt / CombatService.handleShoot.
  private readonly positionHistory = new Map<string, PositionSnapshot[]>();
  private readonly trunks: TrunkObstacle[] = [];
  private readonly compounds: CompoundObstacle[] = [];

  constructor(
    private readonly playersService: PlayersService,
    private readonly terrainService: TerrainService,
  ) {
    this.loadTrunks();
    this.loadCompounds();
  }

  // ── Static world data (trees, compounds) ─────────────────────────────────────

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
   * by trunks. Canopies are deliberately NOT loaded: they neither block shots
   * nor movement (they are drawn only), and skipping them keeps the per-shot
   * cost to the trunks that are actually in the way.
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
      }[] = JSON.parse(file.raw);

      for (const entry of vegetation) {
        if (entry.type !== 'tree') continue;

        const baseScale = entry.scale * 1.2;
        const groundHeight = this.terrainService.getHeight(entry.position[0], entry.position[2]);
        const trunkRadius = TRUNK_COLLIDER_RADIUS * TRUNK_COLLIDER_RADIAL_SCALE * baseScale;
        const trunkHeight = TRUNK_COLLIDER_HEIGHT * baseScale;
        this.trunks.push({
          center: new Vector3(entry.position[0], 0, entry.position[2]),
          radius: trunkRadius,
          bottomY: groundHeight,
          topY: groundHeight + trunkHeight,
        });
      }

      this.logger.log(`Loaded ${this.trunks.length} trunk obstacles for occlusion from ${file.loadedFrom}`);
    } catch (err) {
      // Non-fatal: worst case, trunks don't block shots/sightlines yet —
      // the rest of the server has no other dependency on this data.
      this.logger.warn(`Could not load trunk obstacles from POS.json: ${(err as Error).message}`);
    }
  }

  /**
   * Loads the hand-placed compounds from client/public/compounds.json — the
   * same file the client renders and collides with. Every box carries an
   * absolute world Y, so nothing here depends on this service's (1-unit
   * rounded) terrain heights.
   */
  private loadCompounds(): void {
    const file = this.readClientPublicFile('compounds.json');
    if (file.raw === null) {
      this.logger.warn(
        `Could not find compounds.json in any candidate location (tried: ${file.tried.join(', ')}). Compounds won't block shots or bots until this is fixed.`,
      );
      return;
    }

    try {
      this.setCompounds((JSON.parse(file.raw) as CompoundsFile).compounds);
      const boxCount = this.compounds.reduce((n, c) => n + c.boxes.length, 0);
      this.logger.log(`Loaded ${this.compounds.length} compounds (${boxCount} boxes) from ${file.loadedFrom}`);
    } catch (err) {
      this.logger.warn(`Could not load compounds from compounds.json: ${(err as Error).message}`);
    }
  }

  /** Replaces the compound set (also the entry point for tests). */
  setCompounds(compounds: readonly Compound[]): void {
    this.compounds.length = 0;
    for (const compound of compounds) {
      const min = new Vector3(Infinity, Infinity, Infinity);
      const max = new Vector3(-Infinity, -Infinity, -Infinity);
      const boxes = compound.boxes.map((box) => {
        const obstacle = this.toBoxObstacle(box);
        // Y-rotated box: its world AABB is bounded by the horizontal radius.
        const reach = Math.hypot(obstacle.halfExtents.x, obstacle.halfExtents.z);
        min.min(new Vector3(box.center[0] - reach, box.center[1] - obstacle.halfExtents.y, box.center[2] - reach));
        max.max(new Vector3(box.center[0] + reach, box.center[1] + obstacle.halfExtents.y, box.center[2] + reach));
        return obstacle;
      });
      this.compounds.push({ compound, boxes, min, max });
    }
  }

  private toBoxObstacle(box: CompoundBox): BoxObstacle {
    return {
      center: new Vector3(box.center[0], box.center[1], box.center[2]),
      halfExtents: new Vector3(box.size[0] / 2, box.size[1] / 2, box.size[2] / 2),
      rotationY: box.rotationY,
      cos: Math.cos(-box.rotationY),
      sin: Math.sin(-box.rotationY),
    };
  }

  /** True if (x, z) is inside any compound's bounds grown by `margin`. */
  isInsideCompound(x: number, z: number, margin = 0): boolean {
    return this.compounds.some((c) => insideBounds(c.compound.bounds, x, z, margin));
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
        if (Math.abs(o) > half) return false;
        continue;
      }
      let t0 = (-half - o) / d;
      let t1 = (half - o) / d;
      if (t0 > t1) [t0, t1] = [t1, t0];
      if (t0 > tEnter) tEnter = t0;
      if (t1 < tExit) tExit = t1;
      if (tEnter > tExit) return false;
    }

    return tEnter > 0 && tEnter < distance;
  }

  /** Cheap slab test of the ray segment against a compound's world AABB. */
  private isSegmentNearCompound(rayOrigin: Vector3, rayDirection: Vector3, distance: number, c: CompoundObstacle): boolean {
    let tEnter = 0;
    let tExit = distance;
    const axes: [number, number, number, number][] = [
      [rayOrigin.x, rayDirection.x, c.min.x, c.max.x],
      [rayOrigin.y, rayDirection.y, c.min.y, c.max.y],
      [rayOrigin.z, rayDirection.z, c.min.z, c.max.z],
    ];
    for (const [o, d, lo, hi] of axes) {
      if (Math.abs(d) < 1e-12) {
        if (o < lo || o > hi) return false;
        continue;
      }
      let t0 = (lo - o) / d;
      let t1 = (hi - o) / d;
      if (t0 > t1) [t0, t1] = [t1, t0];
      if (t0 > tEnter) tEnter = t0;
      if (t1 < tExit) tExit = t1;
      if (tEnter > tExit) return false;
    }
    return true;
  }

  /** Ray vs a single trunk, modeled as a vertical (Y-axis) cylinder. */
  private isRayOccludedByTrunk(
    rayOrigin: Vector3,
    rayDirection: Vector3,
    distance: number,
    trunk: TrunkObstacle,
  ): boolean {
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
      if (c > 0) return false;
      tEnterCylinder = 0;
      tExitCylinder = Infinity;
    } else {
      const discriminant = b * b - 4 * a * c;
      if (discriminant < 0) return false;

      const sqrtDisc = Math.sqrt(discriminant);
      const t0 = (-b - sqrtDisc) / (2 * a);
      const t1 = (-b + sqrtDisc) / (2 * a);
      tEnterCylinder = Math.min(t0, t1);
      tExitCylinder = Math.max(t0, t1);
    }

    // Entirely behind the shooter, or beyond the point being tested.
    if (tExitCylinder <= 0) return false;
    if (tEnterCylinder >= distance) return false;

    // Range of distances over which the ray is within the trunk's height.
    let tEnterBand: number;
    let tExitBand: number;
    if (Math.abs(rayDirection.y) < 1e-9) {
      if (rayOrigin.y < trunk.bottomY || rayOrigin.y > trunk.topY) return false;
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

    return tEnter <= tExit;
  }

  /**
   * True if terrain, a compound box, OR a trunk blocks the straight line from
   * `rayOrigin` to a point `distance` away along `rayDirection`. The single
   * check callers (shot resolution, bot line-of-sight) should use instead of
   * terrain-only occlusion. Tree canopies are intentionally absent: they are
   * decoration only and block neither shots nor sight.
   *
   * Waist-high crates only block rays that pass through them, so a shot fired
   * from above (the third-person camera sits ~6 up) clears them; walls are tall
   * enough that nothing flies over.
   */
  isPathOccluded(rayOrigin: Vector3, rayDirection: Vector3, distance: number): boolean {
    if (this.isRayOccludedByTerrain(rayOrigin, rayDirection, distance)) return true;

    for (const compound of this.compounds) {
      if (!this.isSegmentNearCompound(rayOrigin, rayDirection, distance, compound)) continue;
      for (const box of compound.boxes) {
        if (this.isRayOccludedByBox(rayOrigin, rayDirection, distance, box)) return true;
      }
    }

    for (const trunk of this.trunks) {
      if (this.isRayOccludedByTrunk(rayOrigin, rayDirection, distance, trunk)) return true;
    }

    return false;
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
   * Pushes a ground-level point out of any trunk and out of every compound's
   * bounds, in the XZ plane. Real players get trunk collision from
   * TreeColliders' contact resolution in TPP.tsx — bots move server-side with
   * no client collider, so movement here has to run the same shape math or bots
   * just walk straight through trunks. Bots have no pathfinding, so instead of
   * threading through a compound's walls they are simply kept outside its
   * bounds (they slide along the edge). Only resolves XZ: callers always
   * re-snap Y from terrain height right after.
   */
  resolveGroundObstacles(position: Vector3, radius: number): Vector3 {
    const resolved = position.clone();

    for (const { compound } of this.compounds) {
      const b = compound.bounds;
      if (!insideBounds(b, resolved.x, resolved.z, radius)) continue;

      // Nearest way out of the (radius-grown) rectangle.
      const toMinX = resolved.x - (b.minX - radius);
      const toMaxX = b.maxX + radius - resolved.x;
      const toMinZ = resolved.z - (b.minZ - radius);
      const toMaxZ = b.maxZ + radius - resolved.z;
      const nearest = Math.min(toMinX, toMaxX, toMinZ, toMaxZ);
      const EPS = 0.01;
      if (nearest === toMinX) resolved.x = b.minX - radius - EPS;
      else if (nearest === toMaxX) resolved.x = b.maxX + radius + EPS;
      else if (nearest === toMinZ) resolved.z = b.minZ - radius - EPS;
      else resolved.z = b.maxZ + radius + EPS;
    }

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

  getNearbySocketIds(roomId: string, socketId: string, cellKey: string): string[] {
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

    nearby.delete(socketId);
    return Array.from(nearby);
  }

  /**
   * Removes the socket from its current cell, inserts it at the new position,
   * and returns nearby socket IDs (excluding self) for broadcast. Cells are
   * namespaced by roomId so proximity never leaks across rooms.
   */
  updatePlayerCell(roomId: string, socketId: string, position: Vector3): string[] {
    for (const [key, set] of this.grid) {
      if (set.has(socketId)) {
        set.delete(socketId);
        if (set.size === 0) this.grid.delete(key);
        break;
      }
    }

    const cellKey = this.getCellKey(roomId, position);
    if (!this.grid.has(cellKey)) this.grid.set(cellKey, new Set());
    this.grid.get(cellKey)!.add(socketId);

    return this.getNearbySocketIds(roomId, socketId, cellKey);
  }

  removeFromGrid(socketId: string): void {
    this.clearPositionHistory(socketId);

    for (const [key, set] of this.grid) {
      if (set.has(socketId)) {
        set.delete(socketId);
        if (set.size === 0) this.grid.delete(key);
        return;
      }
    }
  }

  // ── Position history (lag compensation) ─────────────────────────────────────

  /** Records a position sample and trims anything older than the buffer needs. */
  recordPosition(socketId: string, position: Vector3, time: number = Date.now()): void {
    let history = this.positionHistory.get(socketId);
    if (!history) {
      history = [];
      this.positionHistory.set(socketId, history);
    }

    history.push({ position: position.clone(), time });

    const cutoff = time - POSITION_HISTORY_MAX_AGE_MS;
    while (history.length > 1 && history[0].time < cutoff) history.shift();
  }

  clearPositionHistory(socketId: string): void {
    this.positionHistory.delete(socketId);
  }

  /**
   * Returns the target's interpolated position at `time` (typically
   * `now - rewindMs`), for testing a shot against where they actually were
   * instead of where they are now. Falls back to the newest/oldest sample if
   * `time` falls outside the buffered range, and to `null` if nothing's
   * buffered yet (caller should fall back to the live position).
   */
  getPositionAt(socketId: string, time: number): Vector3 | null {
    const history = this.positionHistory.get(socketId);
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

  // ── Spawn ─────────────────────────────────────────────────────────────────────

  // How far from a compound's bounds a spawn must stay (so the capsule never
  // starts against a wall).
  private static readonly SPAWN_COMPOUND_MARGIN = 3;

  private randomSpawnPoint(): Vector3 {
    // Never inside a compound (so never inside one of its boxes). Compounds
    // cover a tiny fraction of the spawn square, so this almost never loops.
    for (let i = 0; i < 100; i++) {
      const x = Math.random() * 200 - 100;
      const z = Math.random() * 200 - 100;
      if (!this.isInsideCompound(x, z, PhysicsService.SPAWN_COMPOUND_MARGIN)) return new Vector3(x, 0, z);
    }
    return new Vector3(0, 0, 0);
  }

  private distance3D(a: Vector3, b: Vector3): number {
    return Math.sqrt(
      (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2,
    );
  }

  async getSpawnPosition(roomId: string): Promise<Vector3> {
    const roomPlayers = await this.playersService.getAllPlayersFromRoom(roomId);
    const playerList = Object.values(roomPlayers);

    // Widened from 50 — at 50 a full room (up to ~20 bots+players in the
    // 200x200 map) packed tightly enough that spawns/respawns often landed
    // bots right next to each other, so idle bots would immediately lock
    // onto the nearest bot instead of drifting toward the player.
    const MIN_DISTANCE = 70;
    const MAX_ATTEMPTS = 50;

    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const candidate = this.randomSpawnPoint();
      let safe = true;

      for (const player of playerList) {
        if (this.distance3D(candidate, player.position) < MIN_DISTANCE) {
          safe = false;
          break;
        }
      }

      if (safe) return candidate;
    }

    return this.randomSpawnPoint();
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
   * Walks the ray up to `distance` in fixed steps and checks whether it dips
   * below ground height at any sample point — i.e. whether a hill sits
   * between the shooter and the point being tested. Used to stop shots from
   * registering through terrain (e.g. two players on opposite sides of a hill).
   */
  isRayOccludedByTerrain(
    rayOrigin: Vector3,
    rayDirection: Vector3,
    distance: number,
  ): boolean {
    // Since the ray is straight, its lowest y along the whole segment is at
    // one of its two endpoints. If even the lower endpoint stays above the
    // highest point the terrain could ever reach, no hill anywhere can be
    // poking into this ray — skip the sample walk entirely.
    const endY = rayOrigin.y + rayDirection.y * distance;
    if (Math.min(rayOrigin.y, endY) > MAX_TERRAIN_HEIGHT) return false;

    for (let traveled = TERRAIN_SAMPLE_STEP; traveled < distance; traveled += TERRAIN_SAMPLE_STEP) {
      const point = rayOrigin.clone().add(rayDirection.clone().multiplyScalar(traveled));
      const groundHeight = this.terrainService.getHeight(point.x, point.z);

      if (point.y < groundHeight) return true;
    }

    return false;
  }
}