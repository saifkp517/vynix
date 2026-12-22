// What stops a fireball in the tutorial: the ground and the trees, as
// the server's PhysicsService has them for a match.
import { terrainHeight } from '../../../shared/terrain';
import {
  CANOPY_PLATE_RADIUS,
  CANOPY_PLATE_SCALE,
  CANOPY_PLATE_Y_OFFSET,
  TOP_CANOPY_RADIUS,
  TOP_CANOPY_SCALE,
  TOP_CANOPY_Y_OFFSET,
  TRUNK_COLLIDER_HEIGHT,
  TRUNK_COLLIDER_RADIAL_SCALE,
  TRUNK_COLLIDER_RADIUS,
} from '../../../shared/treeConstants';
import type { Point } from './layout';

/** An entry of the map's POS.json. */
export interface VegetationEntry {
  type: string;
  position: number[];
  scale: number;
  canopyHeightOffset?: number;
}

interface Trunk { x: number; z: number; radius: number; bottom: number; top: number }
/** A flattened canopy: round seen from above, so its rotation doesn't matter. */
interface Dome { x: number; y: number; z: number; radius: number; halfHeight: number }

export interface Cover {
  trunks: Trunk[];
  domes: Dome[];
}

export function buildCover(vegetation: VegetationEntry[]): Cover {
  const cover: Cover = { trunks: [], domes: [] };
  for (const v of vegetation) {
    if (v.type !== 'tree') continue;
    const [x, , z] = v.position;
    const scale = v.scale * 1.2;
    const groundY = terrainHeight(x, z);
    cover.trunks.push({
      x, z,
      radius: TRUNK_COLLIDER_RADIUS * TRUNK_COLLIDER_RADIAL_SCALE * scale,
      bottom: groundY,
      top: groundY + TRUNK_COLLIDER_HEIGHT * scale,
    });
    cover.domes.push(
      {
        x, z,
        y: groundY + (CANOPY_PLATE_Y_OFFSET + (v.canopyHeightOffset ?? 0)) * scale,
        radius: CANOPY_PLATE_RADIUS * CANOPY_PLATE_SCALE[0] * scale,
        halfHeight: CANOPY_PLATE_RADIUS * CANOPY_PLATE_SCALE[1] * scale,
      },
      {
        x, z,
        y: groundY + TOP_CANOPY_Y_OFFSET * scale,
        radius: TOP_CANOPY_RADIUS * TOP_CANOPY_SCALE[0] * scale,
        halfHeight: TOP_CANOPY_RADIUS * TOP_CANOPY_SCALE[1] * scale,
      },
    );
  }
  return cover;
}

const TERRAIN_STEP = 0.75;

/** Where the ray enters the upright cylinder, or Infinity. */
function trunkEntry(o: Point, d: Point, t: Trunk): number {
  const ox = o.x - t.x;
  const oz = o.z - t.z;
  const a = d.x * d.x + d.z * d.z;
  if (a === 0) return Infinity;
  const b = 2 * (ox * d.x + oz * d.z);
  const disc = b * b - 4 * a * (ox * ox + oz * oz - t.radius * t.radius);
  if (disc < 0) return Infinity;
  const entry = (-b - Math.sqrt(disc)) / (2 * a);
  const y = o.y + d.y * entry;
  return entry > 0 && y >= t.bottom && y <= t.top ? entry : Infinity;
}

/** Where the ray enters the flattened canopy, or Infinity. */
function domeEntry(o: Point, d: Point, dome: Dome): number {
  // Stretched upright until it is a sphere.
  const k = dome.radius / dome.halfHeight;
  const ox = o.x - dome.x;
  const oy = (o.y - dome.y) * k;
  const oz = o.z - dome.z;
  const dy = d.y * k;
  const a = d.x * d.x + dy * dy + d.z * d.z;
  const b = 2 * (ox * d.x + oy * dy + oz * d.z);
  const disc = b * b - 4 * a * (ox * ox + oy * oy + oz * oz - dome.radius * dome.radius);
  if (disc < 0) return Infinity;
  const entry = (-b - Math.sqrt(disc)) / (2 * a);
  return entry > 0 ? entry : Infinity;
}

/**
 * Distance along the segment (from `o`, unit direction `d`, `length` long) to
 * the first solid thing, or Infinity if it is clear.
 */
export function firstBlocker(cover: Cover, o: Point, d: Point, length: number): number {
  let best = Infinity;
  const steps = Math.max(1, Math.ceil(length / TERRAIN_STEP));
  for (let i = 1; i <= steps; i++) {
    const t = (length * i) / steps;
    if (o.y + d.y * t < terrainHeight(o.x + d.x * t, o.z + d.z * t)) {
      best = t;
      break;
    }
  }
  const near = (x: number, z: number, radius: number) =>
    Math.hypot(x - (o.x + (d.x * length) / 2), z - (o.z + (d.z * length) / 2)) <= length / 2 + radius + 0.01;
  for (const t of cover.trunks) if (near(t.x, t.z, t.radius)) best = Math.min(best, trunkEntry(o, d, t));
  for (const dome of cover.domes) if (near(dome.x, dome.z, dome.radius)) best = Math.min(best, domeEntry(o, d, dome));
  return best <= length ? best : Infinity;
}

/**
 * Where the ray (unit direction) hits an upright capsule-like body: the test
 * the server uses for a direct hit (PhysicsService.rayIntersectsVerticalCapsule).
 */
export function bodyEntry(o: Point, d: Point, center: Point, radius: number, halfHeight: number): number {
  const ox = o.x - center.x;
  const oz = o.z - center.z;
  const a = d.x * d.x + d.z * d.z;
  const b = 2 * (ox * d.x + oz * d.z);
  const c = ox * ox + oz * oz - radius * radius;
  let enter = 0;
  let exit = Infinity;
  if (a === 0) {
    if (c > 0) return Infinity;
  } else {
    const disc = b * b - 4 * a * c;
    if (disc < 0) return Infinity;
    enter = (-b - Math.sqrt(disc)) / (2 * a);
    exit = (-b + Math.sqrt(disc)) / (2 * a);
  }
  const top = center.y + halfHeight;
  const bottom = center.y - halfHeight;
  if (Math.abs(d.y) < 1e-9) {
    if (o.y < bottom || o.y > top) return Infinity;
  } else {
    const t0 = (top - o.y) / d.y;
    const t1 = (bottom - o.y) / d.y;
    enter = Math.max(enter, Math.min(t0, t1));
    exit = Math.min(exit, Math.max(t0, t1));
  }
  const from = Math.max(enter, 0);
  return from <= exit ? from : Infinity;
}
