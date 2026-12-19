// Single source of truth for the hand-placed box "compounds" (walls + crates)
// that sit in the forest. The data itself lives in client/public/compounds.json
// (generated once by server/scripts/generateCompounds.ts and committed — no
// runtime randomness, every match has the same layout). This file holds the
// types, the shared height constants, and a few pure helpers. It is imported
// by the client (rendering, colliders, radar) and the server (shot occlusion,
// spawn and bot exclusion, tree clearing) so neither side can drift.
//
// Every box stores an ABSOLUTE world Y. The server's TerrainService.getHeight
// snaps to a 1-unit grid while the client's getGroundHeight is exact, so
// "ground height at the box" would differ by up to ~0.2 between the two; baking
// the Y into the JSON gives both sides the identical box.

export type CompoundTheme =
  | 'crate_yard'
  | 'stone_ruins'
  | 'log_fort'
  | 'watchtower'
  | 'collapsed_fort';

export type BoxKind = 'wall' | 'crate';

export interface CompoundBox {
  /** World-space center. */
  center: [number, number, number];
  /** Full extents along the box's own local axes: [width(x), height(y), depth(z)]. */
  size: [number, number, number];
  /** Rotation about the Y axis (three.js convention), radians. */
  rotationY: number;
  kind: BoxKind;
  theme: CompoundTheme;
}

export interface CompoundBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface Compound {
  id: string;
  name: string;
  theme: CompoundTheme;
  /** World-space (x, z) of the compound's center. */
  center: [number, number];
  /** Axis-aligned footprint that contains every box (~30 x 30). */
  bounds: CompoundBounds;
  /** Top surface of the compound's high point: [x, topY, z]. */
  highPoint: [number, number, number];
  /** Gaps in the perimeter: [x, z, width]. */
  entrances: [number, number, number][];
  boxes: CompoundBox[];
}

export interface CompoundsFile {
  version: number;
  compounds: Compound[];
}

// ── Heights (world units) ─────────────────────────────────────────────────────
// The client's player capsule is centred on `position` with half-height
// playerHeight = 3 (TPP.tsx), so it stands 6 tall, feet at the ground.
// The jump (jumpStrength 25, gravity 39.2) rises 25^2 / (2 * 39.2) ~= 8.0
// (about 8.2 with the discrete per-frame integration).
export const PLAYER_CAPSULE_HEIGHT = 6;
export const JUMP_APEX = 8.2;

/** Waist-high: a shot fired from above can pass over it; one jump climbs it. */
export const CRATE_WAIST_HEIGHT = 2;
/** Chest-high: still one jump from the ground (4 + 8.2 < WALL_HEIGHT). */
export const CRATE_CHEST_HEIGHT = 4;
/**
 * About twice the capsule height. Deliberately a little over 2x (12) so that
 * even jumping off a chest-high crate (4 + JUMP_APEX = 12.2) cannot clear it.
 */
export const WALL_HEIGHT = 13;

/** Trees are cleared from a compound's bounds grown by this much. */
export const COMPOUND_TREE_CLEARANCE = 8;

// ── Helpers ───────────────────────────────────────────────────────────────────

/** True if (x, z) lies inside the bounds grown by `margin` on every side. */
export function insideBounds(b: CompoundBounds, x: number, z: number, margin = 0): boolean {
  return x >= b.minX - margin && x <= b.maxX + margin && z >= b.minZ - margin && z <= b.maxZ + margin;
}

/** The compound whose bounds (grown by `margin`) contain (x, z), if any. */
export function findCompoundAt(
  compounds: readonly Compound[],
  x: number,
  z: number,
  margin = 0,
): Compound | undefined {
  return compounds.find((c) => insideBounds(c.bounds, x, z, margin));
}

/** Local-frame test: is (x, y, z) inside the (Y-rotated) box grown by `pad`? */
export function pointInBox(box: CompoundBox, x: number, y: number, z: number, pad = 0): boolean {
  const cos = Math.cos(-box.rotationY);
  const sin = Math.sin(-box.rotationY);
  const rx = x - box.center[0];
  const rz = z - box.center[2];
  const lx = rx * cos + rz * sin;
  const lz = -rx * sin + rz * cos;
  const ly = y - box.center[1];
  return (
    Math.abs(lx) <= box.size[0] / 2 + pad &&
    Math.abs(ly) <= box.size[1] / 2 + pad &&
    Math.abs(lz) <= box.size[2] / 2 + pad
  );
}
