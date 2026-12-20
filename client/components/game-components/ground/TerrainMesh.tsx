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
//   - near-flat faces are green, each a touch lighter or darker than its neighbours;
//   - steep faces are grey-brown rock;
//   - the thin band in between is brown dirt.
// Vertex colours + MeshLambertMaterial({ flatShading }): no textures at all.

import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useRoomStore } from '@/hooks/useRoomStore';
import { terrainHeight } from '../../../../shared/terrain';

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

// Grass shades from the tree canopy's palette (Tree.tsx: crown #1B5E20,
// plate #1F5A3A), kept close to the foliage's darkness.
// Each grass face picks a shade between these two.
const GRASS_DARK = new THREE.Color('#1d5221');
const GRASS_LIGHT = new THREE.Color('#2c6b31');
const DIRT = new THREE.Color('#7a5632');
const ROCK = new THREE.Color('#6b5f54');

// Face-normal thresholds (the normal's Y component = cosine of the slope angle).
const GRASS_MIN_NY = 0.82; // under ~35 degrees: green top
const ROCK_MAX_NY = 0.7; // over ~45 degrees: bare cliff face; the thin band between is dirt

/** Deterministic 0..1 hash of an integer cell pair, so a face keeps its shade across rebuilds. */
function hash2(a: number, b: number, c: number): number {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function faceColour(ny: number, gi: number, gj: number, tri: number, out: THREE.Color): THREE.Color {
  const r = hash2(gi, gj, tri);
  // A ragged boundary: nudge the thresholds per face so the green/dirt/rock
  // edges are not perfectly smooth contour lines.
  const jitter = (hash2(gi + 91, gj - 17, tri) - 0.5) * 0.05;
  const shade = 0.9 + r * 0.2; // each face slightly lighter or darker
  if (ny >= GRASS_MIN_NY + jitter) {
    out.copy(GRASS_DARK).lerp(GRASS_LIGHT, hash2(gi, gj, tri + 7));
  } else if (ny >= ROCK_MAX_NY + jitter) {
    out.copy(DIRT);
  } else {
    out.copy(ROCK);
  }
  return out.multiplyScalar(shade);
}

// ── Chunk geometry ────────────────────────────────────────────────────────────

const _c = new THREE.Color();
/** How far chunk skirts hang below the edge: deeper than any gap between detail levels. */
const SKIRT_DEPTH = 12;

export function buildChunkGeometry(ci: number, cj: number, cell: number): THREE.BufferGeometry {
  const n = Math.round(CHUNK_SIZE / cell);
  const x0 = ci * CHUNK_SIZE;
  const z0 = cj * CHUNK_SIZE;

  // Heights at the (n+1)^2 grid corners; every corner is shared by up to four cells.
  const stride = n + 1;
  const heights = new Float32Array(stride * stride);
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) heights[j * stride + i] = terrainHeight(x0 + i * cell, z0 + j * cell);
  }

  // Skirt: two triangles per edge cell on each of the four sides, hanging
  // SKIRT_DEPTH below the edge.
  const triCount = n * n * 2 + 4 * n * 2;
  const positions = new Float32Array(triCount * 9);
  const colours = new Float32Array(triCount * 9);
  let p = 0;

  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    gi: number, gj: number, tri: number,
  ) => {
    // Face normal (a, b, c wound counter-clockwise seen from above).
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    faceColour(ny / len, gi, gj, tri, _c);
    positions[p] = ax; positions[p + 1] = ay; positions[p + 2] = az;
    positions[p + 3] = bx; positions[p + 4] = by; positions[p + 5] = bz;
    positions[p + 6] = cx; positions[p + 7] = cy; positions[p + 8] = cz;
    for (let k = 0; k < 3; k++) {
      colours[p + k * 3] = _c.r;
      colours[p + k * 3 + 1] = _c.g;
      colours[p + k * 3 + 2] = _c.b;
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
      const gi = ci * n + i;
      const gj = cj * n + j;
      // Alternate the diagonal so no direction is favoured.
      if (((gi + gj) & 1) === 0) {
        pushTri(xa, h00, za, xa, h01, zb, xb, h10, za, gi, gj, 0);
        pushTri(xb, h10, za, xa, h01, zb, xb, h11, zb, gi, gj, 1);
      } else {
        pushTri(xa, h00, za, xa, h01, zb, xb, h11, zb, gi, gj, 0);
        pushTri(xa, h00, za, xb, h11, zb, xb, h10, za, gi, gj, 1);
      }
    }
  }

  // Skirts. Winding does not matter much (they are only ever seen in a crack),
  // but both faces are emitted so a crack never shows sky from either side.
  const skirt = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, gi: number, gj: number) => {
    pushTri(ax, ay, az, bx, by, bz, ax, ay - SKIRT_DEPTH, az, gi, gj, 5);
    pushTri(bx, by, bz, bx, by - SKIRT_DEPTH, bz, ax, ay - SKIRT_DEPTH, az, gi, gj, 6);
  };
  for (let i = 0; i < n; i++) {
    const xa = x0 + i * cell, xb = xa + cell;
    // south edge (j = 0) and north edge (j = n)
    skirt(xa, heights[i], z0, xb, heights[i + 1], z0, ci * n + i, cj * n);
    const zn = z0 + n * cell;
    skirt(xb, heights[n * stride + i + 1], zn, xa, heights[n * stride + i], zn, ci * n + i, cj * n + n);
  }
  for (let j = 0; j < n; j++) {
    const za = z0 + j * cell, zb = za + cell;
    // west edge (i = 0) and east edge (i = n)
    skirt(x0, heights[(j + 1) * stride], zb, x0, heights[j * stride], za, ci * n, cj * n + j);
    const xn = x0 + n * cell;
    skirt(xn, heights[j * stride + n], za, xn, heights[(j + 1) * stride + n], zb, ci * n + n, cj * n + j);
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
}

interface Chunk {
  mesh: THREE.Mesh;
  level: number;
}

const CHUNKS_PER_SIDE = Math.ceil((WORLD_HALF * 2) / CHUNK_SIZE);
const FIRST_CHUNK = -Math.floor(CHUNKS_PER_SIDE / 2);

export const TerrainMesh: React.FC<TerrainMeshProps> = ({ playerCenterRef, quality, onReady }) => {
  const groupRef = useRef<THREE.Group>(null);
  const chunks = useRef(new Map<string, Chunk>());
  const lastChunk = useRef<{ ci: number; cj: number } | null>(null);
  const queue = useRef<{ ci: number; cj: number; level: number }[]>([]);
  const readyRef = useRef(false);
  const stats = useRef({ vertices: 0, triangles: 0 });

  const material = useMemo(
    () => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide }),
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

  const setChunk = (ci: number, cj: number, level: number) => {
    const group = groupRef.current;
    if (!group) return;
    const key = `${ci},${cj}`;
    const old = chunks.current.get(key);
    if (old && old.level === level) return;
    const geometry = buildChunkGeometry(ci, cj, levels[level].cell);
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
    chunks.current.set(key, { mesh, level });
  };

  /** Every chunk of the map whose detail level should change, nearest first. */
  const plan = (fx: number, fz: number) => {
    const wanted: { ci: number; cj: number; level: number; d: number }[] = [];
    for (let cj = FIRST_CHUNK; cj < FIRST_CHUNK + CHUNKS_PER_SIDE; cj++) {
      for (let ci = FIRST_CHUNK; ci < FIRST_CHUNK + CHUNKS_PER_SIDE; ci++) {
        const d = Math.hypot((ci + 0.5) * CHUNK_SIZE - fx, (cj + 0.5) * CHUNK_SIZE - fz);
        const current = chunks.current.get(`${ci},${cj}`)?.level;
        const level = levelFor(d, current);
        if (level !== current) wanted.push({ ci, cj, level, d });
      }
    }
    wanted.sort((a, b) => a.d - b.d);
    queue.current = wanted;
  };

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
