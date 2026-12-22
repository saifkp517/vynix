// Where the tutorial takes place, on the normal map: a flat, open spot (ground
// within about 4 units of level, no trunk near the middle) for most lessons, and
// a cliff up to a table land for the climb and the high slam. Nothing is more
// than ~50 units from where the player stands, so the fog of the lowest graphics
// level never hides it.
//
// Plain TypeScript with only relative imports of shared/, like the rest of
// lib/tutorial, so the server's jest can run it.
import { terrainHeight } from '../../../shared/terrain';

export interface Point {
  x: number;
  y: number;
  z: number;
}

/** Eye height above the feet: a player's position is at eye level (TPP, server players.types). */
export const PLAYER_HEIGHT = 3;

/** The middle of the tutorial ground. Everything else is placed east/south of it. */
export const SITE = { x: -252, z: -172 };

/** A spot on the map `east` and `south` of the middle. */
export const ground = (east: number, south: number): { x: number; z: number } => ({
  x: SITE.x + east,
  z: SITE.z + south,
});

/** Where a player standing on the ground there has their position (eye level). */
export function standing(east: number, south: number): Point {
  const { x, z } = ground(east, south);
  return { x, y: terrainHeight(x, z) + PLAYER_HEIGHT, z };
}

/** Camera headings (TPP: forward is (-sin yaw, -cos yaw)). */
export const YAW = { east: -Math.PI / 2, west: Math.PI / 2 };

// ── The climb ──
// A cliff from low ground up to a table land, as the map has it. Pushing into a
// cliff while jumping gains a few units of its face each time, so it takes
// several presses of the jump key: a single jump rises about 8.
/** The middle of the cliff's face, and the way up it (a unit vector on the ground). */
const CLIFF = { x: 421, z: -242, upX: -0.55, upZ: 0.835 };

/** The ground `up` units towards the table land from the cliff's face (negative: below it) and `side` units along it. */
export const atCliff = (up: number, side = 0): { x: number; z: number } => ({
  x: CLIFF.x + CLIFF.upX * up - CLIFF.upZ * side,
  z: CLIFF.z + CLIFF.upZ * up + CLIFF.upX * side,
});

/** Where a player standing on the ground there has their position (eye level). */
export function standingAtCliff(up: number, side = 0): Point {
  const { x, z } = atCliff(up, side);
  return { x, y: terrainHeight(x, z) + PLAYER_HEIGHT, z };
}

/** Camera headings at the cliff: facing it from below, and looking off the table land. */
export const CLIFF_YAW = {
  up: Math.atan2(-CLIFF.upX, -CLIFF.upZ),
  down: Math.atan2(CLIFF.upX, CLIFF.upZ),
};

/** Eye level of someone standing on the table land by the edge. */
export const TABLE_LAND_Y = standingAtCliff(8).y;

/** Whether a player at `p` stands on the table land (not still jumping up to it). */
export function onTableLand(p: Point): boolean {
  const feet = p.y - PLAYER_HEIGHT;
  return p.y > TABLE_LAND_Y - 3 && feet - terrainHeight(p.x, p.z) < 0.5;
}
