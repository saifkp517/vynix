// The ground: faceted, flat-shaded low-poly terrain built from the shared
// height function (shared/terrain.ts), the very same one the player, bots and
// server stand on.
//
// The whole map is built at load as square chunks, each at one of three
// detail levels picked by its distance from the player: fine near the player
// (cliffs read sharp), coarser further out, very coarse at the far side of the
// map, where a 2-unit cell would be smaller than a pixel. As the player moves,
// only chunks whose level changes are rebuilt, a few per frame, so the map is
// never missing anywhere. Each chunk carries a skirt (a strip hanging down
// from its edges) that hides the cracks where neighbours of different detail
// meet. Each chunk is NON-INDEXED (three private vertices per triangle) so
// every face can take its own colour:
//   - near-flat faces are grass: broad light, dark and mossy patches taken from
//     noise on world position, each face a touch lighter or darker;
//   - steep faces are grey-brown rock;
//   - the thin band in between is orange-brown dirt.
// Soft shade round trunk bases and under canopies is baked into the vertex
// colours as each chunk is built (TreeShade below).
// Vertex colours + MeshLambertMaterial({ flatShading }): no textures at all.

import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Vegetation } from '@/app/types/types';
import { useRoomStore } from '@/hooks/useRoomStore';
import { litByOrbs } from '../player/orbLight';
import { terrainHeight } from '../../../../shared/terrain';
import {
  CANOPY_PLATE_RADIUS,
  CANOPY_PLATE_SCALE,
  CANOPY_PLATE_Y_OFFSET,
  TRUNK_COLLIDER_RADIUS,
} from '../../../../shared/treeConstants';

/** Side of one chunk in world units. */
export const CHUNK_SIZE = 48;
/** The ground mesh stops here; the mountain wall stands at +-1000. */
const WORLD_HALF = 1008;

export interface TerrainQuality {
  /**
   * Detail levels, nearest first: a chunk uses the first level whose `upTo`
   * covers the distance from the player to the chunk's centre (the last level
   * covers the rest of the map). `cell` is world units between vertices and
   * must divide CHUNK_SIZE evenly.
   */
  levels: { cell: number; upTo: number }[];
}

// Desktop: 2-unit cells out to 110, 8 to 220, then one quad per 48-unit
// chunk for the rest of the map (deep in the fog by then: FogExp2 1/100).
// Phones: coarser and shorter at every level.
export const DESKTOP_TERRAIN: TerrainQuality = {
  levels: [
    { cell: 2, upTo: 110 },
    { cell: 8, upTo: 220 },
    { cell: 48, upTo: Infinity },
  ],
};
export const TOUCH_TERRAIN: TerrainQuality = {
  levels: [
    { cell: 3, upTo: 80 },
    { cell: 12, upTo: 180 },
    { cell: 48, upTo: Infinity },
  ],
};

/** Stretch a terrain profile's detail distances by the graphics draw-distance scale. */
export function scaleTerrain(q: TerrainQuality, scale: number): TerrainQuality {
  return { levels: q.levels.map((l) => ({ cell: l.cell, upTo: l.upTo * scale })) };
}

/** Hysteresis so a chunk on a level boundary does not flip back and forth. */
const LEVEL_SLACK = CHUNK_SIZE * 0.5;

// ── Colours ───────────────────────────────────────────────────────────────────

// Picked by how they render under Ground's lights and ACES tone mapping, which
// is not the hex written here.
const GRASS_DARK = new THREE.Color('#4a6033');
const GRASS_MID = new THREE.Color('#5c7238');
const GRASS_LIGHT = new THREE.Color('#70833f');
const GRASS_MOSS = new THREE.Color('#456340');
const DIRT = new THREE.Color('#8a5f3a');
const ROCK = new THREE.Color('#736c60');

// Face-normal thresholds (the normal's Y component = cosine of the slope angle).
const GRASS_MIN_NY = 0.82; // under ~35 degrees: green top
const ROCK_MAX_NY = 0.7; // over ~45 degrees: bare cliff face; the thin band between is dirt

/** Deterministic 0..1 hash of an integer cell pair, so a face keeps its shade across rebuilds. */
function hash2(a: number, b: number, c: number): number {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smoothstep = (a: number, b: number, v: number) => {
  const t = v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a);
  return t * t * (3 - 2 * t);
};

/** Smooth 0..1 noise with features about `size` units across. Depends only on world position. */
function valueNoise(x: number, z: number, size: number, salt: number): number {
  const u = x / size;
  const v = z / size;
  const i = Math.floor(u);
  const j = Math.floor(v);
  const fu = smoothstep(0, 1, u - i);
  const fv = smoothstep(0, 1, v - j);
  const a = hash2(i, j, salt);
  const b = hash2(i + 1, j, salt);
  const c = hash2(i, j + 1, salt);
  const d = hash2(i + 1, j + 1, salt);
  return a + (b - a) * fu + (c - a + (a - b - c + d) * fu) * fv;
}

/** The grass patch colour at (x, z): the same whatever chunk or detail level asks. */
function grassColour(x: number, z: number, out: THREE.Color): THREE.Color {
  const tone = 0.65 * valueNoise(x, z, 46, 101) + 0.35 * valueNoise(x, z, 17, 102);
  out.copy(GRASS_DARK).lerp(GRASS_MID, smoothstep(0.3, 0.47, tone)).lerp(GRASS_LIGHT, smoothstep(0.53, 0.7, tone));
  return out.lerp(GRASS_MOSS, smoothstep(0.57, 0.74, valueNoise(x, z, 29, 103)));
}

/** A face's colour; `grass` is the patch colour of the cell it belongs to. */
function faceColour(
  ny: number, gi: number, gj: number, tri: number, grass: THREE.Color, out: THREE.Color,
): THREE.Color {
  const r = hash2(gi, gj, tri);
  // A ragged boundary: nudge the thresholds per face so the green/dirt/rock
  // edges are not perfectly smooth contour lines.
  const jitter = (hash2(gi + 91, gj - 17, tri) - 0.5) * 0.05;
  const shade = 0.91 + r * 0.18; // each face slightly lighter or darker
  if (ny >= GRASS_MIN_NY + jitter) {
    out.copy(grass);
  } else if (ny >= ROCK_MAX_NY + jitter) {
    out.copy(DIRT);
  } else {
    out.copy(ROCK);
  }
  return out.multiplyScalar(shade);
}

// ── Tree shade ────────────────────────────────────────────────────────────────

// Brightness multipliers (linear light) at the foot of a trunk and under a canopy.
const TRUNK_SHADE = 0.38;
const CANOPY_SHADE = 0.72;
/** How far past the bark the shade round a trunk fades out. */
const TRUNK_FADE = 6;
/** Cells this fine or finer can show the small ring round a trunk. */
const TRUNK_SHADE_MAX_CELL = 3;
/** Tree.tsx draws a tree at `scale` times this. */
const TREE_SCALE = 1.2;

interface ShadeTree {
  x: number;
  z: number;
  /** Ground height at the trunk. */
  y: number;
  trunk: number;
  canopy: number;
  /** Height of the canopy plate above y. */
  lift: number;
}

/** Every tree, bucketed into chunk-sized squares so a chunk only looks at its neighbours. */
export interface TreeShade {
  buckets: Map<string, ShadeTree[]>;
  /** The widest canopy: how far outside a chunk a tree can still shade it. */
  reach: number;
}

export function indexTrees(trees: Vegetation[]): TreeShade {
  const buckets = new Map<string, ShadeTree[]>();
  let reach = 0;
  for (const tree of trees) {
    if (tree.type !== 'tree') continue;
    const [x, , z] = tree.position;
    const scale = tree.scale * TREE_SCALE;
    const entry = {
      x,
      z,
      y: terrainHeight(x, z),
      trunk: TRUNK_COLLIDER_RADIUS * scale,
      canopy: CANOPY_PLATE_RADIUS * CANOPY_PLATE_SCALE[0] * scale,
      lift: (CANOPY_PLATE_Y_OFFSET + (tree.canopyHeightOffset ?? 0)) * scale,
    };
    reach = Math.max(reach, entry.canopy);
    const key = `${Math.floor(x / CHUNK_SIZE)},${Math.floor(z / CHUNK_SIZE)}`;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(entry);
    else buckets.set(key, [entry]);
  }
  return { buckets, reach };
}

/** The trees whose shade can fall on the chunk with corner (x0, z0). */
function treesOver(shade: TreeShade, x0: number, z0: number): ShadeTree[] {
  const near: ShadeTree[] = [];
  const x1 = x0 + CHUNK_SIZE;
  const z1 = z0 + CHUNK_SIZE;
  const { buckets, reach } = shade;
  for (let j = Math.floor((z0 - reach) / CHUNK_SIZE); j <= Math.floor((z1 + reach) / CHUNK_SIZE); j++) {
    for (let i = Math.floor((x0 - reach) / CHUNK_SIZE); i <= Math.floor((x1 + reach) / CHUNK_SIZE); i++) {
      for (const t of buckets.get(`${i},${j}`) ?? []) {
        const dx = t.x - Math.max(x0, Math.min(x1, t.x));
        const dz = t.z - Math.max(z0, Math.min(z1, t.z));
        if (dx * dx + dz * dz < t.canopy * t.canopy) near.push(t);
      }
    }
  }
  return near;
}

/** Brightness 0..1 of the ground point (x, y, z). Trees do not add up: the darkest of each kind wins. */
function shadeAt(x: number, y: number, z: number, near: ShadeTree[], trunks: boolean): number {
  let trunk = 1;
  let canopy = 1;
  for (const t of near) {
    const dx = x - t.x;
    const dz = z - t.z;
    const d2 = dx * dx + dz * dz;
    if (d2 >= t.canopy * t.canopy) continue; // past the canopy is past the trunk too
    const d = Math.sqrt(d2);
    // Not on a cliff top above the foot of the trunk.
    if (trunks && d < t.trunk + TRUNK_FADE && y - t.y < 8) {
      trunk = Math.min(trunk, TRUNK_SHADE + (1 - TRUNK_SHADE) * smoothstep(t.trunk, t.trunk + TRUNK_FADE, d));
    }
    // Nor on ground that stands above the canopy.
    if (y - t.y < t.lift) {
      canopy = Math.min(canopy, CANOPY_SHADE + (1 - CANOPY_SHADE) * smoothstep(t.canopy * 0.5, t.canopy, d));
    }
  }
  return trunk * canopy;
}

// ── Chunk geometry ────────────────────────────────────────────────────────────

const _c = new THREE.Color();
/** How far chunk skirts hang below the edge: deeper than any gap between detail levels. */
const SKIRT_DEPTH = 12;

export function buildChunkGeometry(
  ci: number, cj: number, cell: number, trees: TreeShade | null = null,
): THREE.BufferGeometry {
  const n = Math.round(CHUNK_SIZE / cell);
  const x0 = ci * CHUNK_SIZE;
  const z0 = cj * CHUNK_SIZE;

  // Heights at the (n+1)^2 grid corners; every corner is shared by up to four cells.
  const stride = n + 1;
  const heights = new Float32Array(stride * stride);
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) heights[j * stride + i] = terrainHeight(x0 + i * cell, z0 + j * cell);
  }

  // Tree shade at the same corners. The one-quad chunks far off are too coarse for it.
  const shades = new Float32Array(stride * stride).fill(1);
  const near = trees && cell < CHUNK_SIZE ? treesOver(trees, x0, z0) : [];
  if (near.length) {
    const trunks = cell <= TRUNK_SHADE_MAX_CELL;
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const k = j * stride + i;
        shades[k] = shadeAt(x0 + i * cell, heights[k], z0 + j * cell, near, trunks);
      }
    }
  }

  // Skirt: two triangles per edge cell on each of the four sides, hanging
  // SKIRT_DEPTH below the edge.
  const triCount = n * n * 2 + 4 * n * 2;
  const positions = new Float32Array(triCount * 9);
  const colours = new Float32Array(triCount * 9);
  let p = 0;

  const grass = new THREE.Color(); // the patch colour of the cell being built
  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    gi: number, gj: number, tri: number,
    sa: number, sb: number, sc: number,
  ) => {
    // Face normal (a, b, c wound counter-clockwise seen from above).
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    faceColour(ny / len, gi, gj, tri, grass, _c);
    positions[p] = ax; positions[p + 1] = ay; positions[p + 2] = az;
    positions[p + 3] = bx; positions[p + 4] = by; positions[p + 5] = bz;
    positions[p + 6] = cx; positions[p + 7] = cy; positions[p + 8] = cz;
    for (let k = 0; k < 3; k++) {
      const s = k === 0 ? sa : k === 1 ? sb : sc;
      colours[p + k * 3] = _c.r * s;
      colours[p + k * 3 + 1] = _c.g * s;
      colours[p + k * 3 + 2] = _c.b * s;
    }
    p += 9;
  };

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const xa = x0 + i * cell;
      const xb = xa + cell;
      const za = z0 + j * cell;
      const zb = za + cell;
      const h00 = heights[j * stride + i];
      const h10 = heights[j * stride + i + 1];
      const h01 = heights[(j + 1) * stride + i];
      const h11 = heights[(j + 1) * stride + i + 1];
      const s00 = shades[j * stride + i];
      const s10 = shades[j * stride + i + 1];
      const s01 = shades[(j + 1) * stride + i];
      const s11 = shades[(j + 1) * stride + i + 1];
      const gi = ci * n + i;
      const gj = cj * n + j;
      grassColour((xa + xb) / 2, (za + zb) / 2, grass);
      // The far, very coarse cells are bigger than a patch: one sample each would
      // checker them, so pull them towards the average.
      if (cell > 12) grass.lerp(GRASS_MID, 0.7);
      // Alternate the diagonal so no direction is favoured.
      if (((gi + gj) & 1) === 0) {
        pushTri(xa, h00, za, xa, h01, zb, xb, h10, za, gi, gj, 0, s00, s01, s10);
        pushTri(xb, h10, za, xa, h01, zb, xb, h11, zb, gi, gj, 1, s10, s01, s11);
      } else {
        pushTri(xa, h00, za, xa, h01, zb, xb, h11, zb, gi, gj, 0, s00, s01, s11);
        pushTri(xa, h00, za, xb, h11, zb, xb, h10, za, gi, gj, 1, s00, s11, s10);
      }
    }
  }

  // Skirts. Winding does not matter much (they are only ever seen in a crack),
  // but both faces are emitted so a crack never shows sky from either side.
  // a and b are indices into the corner grid.
  const skirt = (ax: number, az: number, a: number, bx: number, bz: number, b: number, gi: number, gj: number) => {
    const ay = heights[a], by = heights[b], sa = shades[a], sb = shades[b];
    pushTri(ax, ay, az, bx, by, bz, ax, ay - SKIRT_DEPTH, az, gi, gj, 5, sa, sb, sa);
    pushTri(bx, by, bz, bx, by - SKIRT_DEPTH, bz, ax, ay - SKIRT_DEPTH, az, gi, gj, 6, sb, sb, sa);
  };
  for (let i = 0; i < n; i++) {
    const xa = x0 + i * cell, xb = xa + cell;
    // south edge (j = 0) and north edge (j = n)
    skirt(xa, z0, i, xb, z0, i + 1, ci * n + i, cj * n);
    const zn = z0 + n * cell;
    skirt(xb, zn, n * stride + i + 1, xa, zn, n * stride + i, ci * n + i, cj * n + n);
  }
  for (let j = 0; j < n; j++) {
    const za = z0 + j * cell, zb = za + cell;
    // west edge (i = 0) and east edge (i = n)
    skirt(x0, zb, (j + 1) * stride, x0, za, j * stride, ci * n, cj * n + j);
    const xn = x0 + n * cell;
    skirt(xn, za, j * stride + n, xn, zb, (j + 1) * stride + n, ci * n + n, cj * n + j);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}

// ── Component ─────────────────────────────────────────────────────────────────

// Chunks rebuilt per frame when their detail level changes (each ~1-2 ms at
// the finest level). A long queue (the player just respawned far away) is
// worked off faster, at the cost of one hitch.
const CHUNKS_PER_FRAME = 3;
const CHUNKS_PER_FRAME_CATCH_UP = 10;

interface TerrainMeshProps {
  playerCenterRef: React.RefObject<THREE.Vector3>;
  quality: TerrainQuality;
  /** Called once the whole map exists (the ground is "loaded"). */
  onReady?: () => void;
  /** For the baked shade. They may arrive after the ground is built. */
  trees?: Vegetation[];
}

interface Chunk {
  mesh: THREE.Mesh;
  level: number;
  /** The trees it was shaded with. */
  trees: TreeShade | null;
}

const CHUNKS_PER_SIDE = Math.ceil((WORLD_HALF * 2) / CHUNK_SIZE);
const FIRST_CHUNK = -Math.floor(CHUNKS_PER_SIDE / 2);

export const TerrainMesh: React.FC<TerrainMeshProps> = ({ playerCenterRef, quality, onReady, trees }) => {
  const groupRef = useRef<THREE.Group>(null);
  const chunks = useRef(new Map<string, Chunk>());
  const lastChunk = useRef<{ ci: number; cj: number } | null>(null);
  const queue = useRef<{ ci: number; cj: number; level: number }[]>([]);
  const readyRef = useRef(false);
  const stats = useRef({ vertices: 0, triangles: 0 });
  const treeShade = useMemo(() => (trees?.length ? indexTrees(trees) : null), [trees]);
  const shadeRef = useRef(treeShade);

  const material = useMemo(
    () => litByOrbs(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide })),
    [],
  );

  const focus = (): { x: number; z: number } => {
    const c = playerCenterRef.current;
    if (c && (c.x !== 0 || c.z !== 0)) return { x: c.x, z: c.z };
    const spawn = useRoomStore.getState().spawnPoint;
    return spawn ? { x: spawn.x, z: spawn.z } : { x: 0, z: 0 };
  };

  const levels = quality.levels;

  /** Detail level for a chunk at distance d, with slack around the current level. */
  const levelFor = (d: number, current: number | undefined): number => {
    let level = levels.length - 1;
    for (let k = 0; k < levels.length; k++) {
      if (d <= levels[k].upTo) { level = k; break; }
    }
    if (current === undefined || current === level) return level;
    // Only move to a coarser level once clearly past the boundary, and to a
    // finer one once clearly inside it.
    if (level > current && d <= levels[current].upTo + LEVEL_SLACK) return current;
    if (level < current && d > levels[level].upTo - LEVEL_SLACK) return current;
    return level;
  };

  /** Built at this level, with the shade it should have (the coarsest chunks have none). */
  const isCurrent = (chunk: Chunk | undefined, level: number) =>
    !!chunk && chunk.level === level && (levels[level].cell >= CHUNK_SIZE || chunk.trees === shadeRef.current);

  const setChunk = (ci: number, cj: number, level: number) => {
    const group = groupRef.current;
    if (!group) return;
    const key = `${ci},${cj}`;
    const old = chunks.current.get(key);
    if (isCurrent(old, level)) return;
    const geometry = buildChunkGeometry(ci, cj, levels[level].cell, shadeRef.current);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    mesh.userData.kind = 'terrain';
    group.add(mesh);
    const count = geometry.attributes.position.count;
    stats.current.vertices += count;
    stats.current.triangles += count / 3;
    if (old) {
      group.remove(old.mesh);
      const oldCount = old.mesh.geometry.attributes.position.count;
      stats.current.vertices -= oldCount;
      stats.current.triangles -= oldCount / 3;
      old.mesh.geometry.dispose();
    }
    chunks.current.set(key, { mesh, level, trees: shadeRef.current });
  };

  /** Every chunk of the map that needs (re)building, nearest first. */
  const plan = (fx: number, fz: number) => {
    const wanted: { ci: number; cj: number; level: number; d: number }[] = [];
    for (let cj = FIRST_CHUNK; cj < FIRST_CHUNK + CHUNKS_PER_SIDE; cj++) {
      for (let ci = FIRST_CHUNK; ci < FIRST_CHUNK + CHUNKS_PER_SIDE; ci++) {
        const d = Math.hypot((ci + 0.5) * CHUNK_SIZE - fx, (cj + 0.5) * CHUNK_SIZE - fz);
        const chunk = chunks.current.get(`${ci},${cj}`);
        const level = levelFor(d, chunk?.level);
        if (!isCurrent(chunk, level)) wanted.push({ ci, cj, level, d });
      }
    }
    wanted.sort((a, b) => a.d - b.d);
    queue.current = wanted;
  };

  // Trees that arrive (or change) after the ground is built: rebuild the chunks
  // they shade, a few per frame like any other rebuild. Declared before the first
  // build below, so trees already here go straight into it.
  useEffect(() => {
    shadeRef.current = treeShade;
    if (!readyRef.current) return;
    const { x, z } = focus();
    plan(x, z);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeShade]);

  // The whole map is built before the first frame, so there is never a hole.
  useEffect(() => {
    const { x, z } = focus();
    plan(x, z);
    const t0 = performance.now();
    for (const { ci, cj, level } of queue.current) setChunk(ci, cj, level);
    queue.current = [];
    lastChunk.current = { ci: Math.floor(x / CHUNK_SIZE), cj: Math.floor(z / CHUNK_SIZE) };
    const { vertices, triangles } = stats.current;
    console.log(
      `[terrain] ${chunks.current.size} chunks, ${vertices} vertices, ${triangles} triangles ` +
        `(levels ${levels.map((l) => l.cell).join('/')}) built in ${(performance.now() - t0).toFixed(0)} ms`,
    );
    (window as unknown as { __terrainStats?: unknown }).__terrainStats = stats.current;
    readyRef.current = true;
    onReady?.();

    const map = chunks.current;
    return () => {
      for (const { mesh } of map.values()) {
        mesh.parent?.remove(mesh);
        mesh.geometry.dispose();
      }
      map.clear();
      stats.current.vertices = 0;
      stats.current.triangles = 0;
      material.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useFrame(() => {
    if (!readyRef.current) return;
    const { x, z } = focus();
    const ci = Math.floor(x / CHUNK_SIZE);
    const cj = Math.floor(z / CHUNK_SIZE);
    const last = lastChunk.current;
    if (!last || last.ci !== ci || last.cj !== cj) {
      lastChunk.current = { ci, cj };
      plan(x, z);
    }
    const budget = queue.current.length > 12 ? CHUNKS_PER_FRAME_CATCH_UP : CHUNKS_PER_FRAME;
    for (let k = 0; k < budget && queue.current.length > 0; k++) {
      const next = queue.current.shift()!;
      setChunk(next.ci, next.cj, next.level);
    }
  });

  return <group ref={groupRef} />;
};

export default TerrainMesh;
