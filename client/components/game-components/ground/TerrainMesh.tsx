// The ground: faceted, flat-shaded low-poly terrain built from the shared
// height function (shared/terrain.ts), the very same one the player, bots and
// server stand on.
//
// One mesh for the whole 2000x2000 map would be millions of vertices, and
// everything past ~110 units is fogged out anyway, so the ground is built as
// square chunks in a disc around the player, a couple per frame, and dropped
// again once the player is well past them. Each chunk is NON-INDEXED (three
// private vertices per triangle) so every face can take its own colour:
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
  /** World units between vertices (must divide CHUNK_SIZE evenly). */
  cell: number;
  /** Chunks are built when their centre is within this many units of the player. */
  radius: number;
}

// ~2 units per vertex near the player on desktop (cliffs read sharp), a bit
// coarser and a shorter reach on phones.
export const DESKTOP_TERRAIN: TerrainQuality = { cell: 2, radius: 125 };
export const TOUCH_TERRAIN: TerrainQuality = { cell: 2.4, radius: 95 };

// ── Colours ───────────────────────────────────────────────────────────────────

const GRASS = new THREE.Color('#4f8f2e');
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
    out.copy(GRASS);
    // A faint warm/cool drift on top of the brightness, so big plateaus are not one flat green.
    out.offsetHSL((hash2(gi, gj, tri + 7) - 0.5) * 0.02, 0, 0);
  } else if (ny >= ROCK_MAX_NY + jitter) {
    out.copy(DIRT);
  } else {
    out.copy(ROCK);
  }
  return out.multiplyScalar(shade);
}

// ── Chunk geometry ────────────────────────────────────────────────────────────

const _c = new THREE.Color();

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

  const triCount = n * n * 2;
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

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}

// ── Component ─────────────────────────────────────────────────────────────────

// Chunks built per frame once the initial ring exists (each ~1-2 ms). A long
// queue (the player just respawned somewhere far away) is worked off faster so
// there is no visible hole, at the cost of one hitch.
const CHUNKS_PER_FRAME = 3;
const CHUNKS_PER_FRAME_CATCH_UP = 10;
// Chunks further than radius + this are dropped.
const KEEP_MARGIN = CHUNK_SIZE * 1.5;

interface TerrainMeshProps {
  playerCenterRef: React.RefObject<THREE.Vector3>;
  quality: TerrainQuality;
  /** Called once the chunks around the spawn point exist (the ground is "loaded"). */
  onReady?: () => void;
}

export const TerrainMesh: React.FC<TerrainMeshProps> = ({ playerCenterRef, quality, onReady }) => {
  const groupRef = useRef<THREE.Group>(null);
  const chunks = useRef(new Map<string, THREE.Mesh>());
  const lastChunk = useRef<{ ci: number; cj: number } | null>(null);
  const queue = useRef<{ ci: number; cj: number }[]>([]);
  const readyRef = useRef(false);
  const stats = useRef({ vertices: 0, triangles: 0 });

  const material = useMemo(
    () => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
    [],
  );

  const focus = (): { x: number; z: number } => {
    const c = playerCenterRef.current;
    if (c && (c.x !== 0 || c.z !== 0)) return { x: c.x, z: c.z };
    const spawn = useRoomStore.getState().spawnPoint;
    return spawn ? { x: spawn.x, z: spawn.z } : { x: 0, z: 0 };
  };

  const addChunk = (ci: number, cj: number) => {
    const group = groupRef.current;
    if (!group) return;
    const key = `${ci},${cj}`;
    if (chunks.current.has(key)) return;
    const geometry = buildChunkGeometry(ci, cj, quality.cell);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    mesh.userData.kind = 'terrain';
    group.add(mesh);
    chunks.current.set(key, mesh);
    const count = geometry.attributes.position.count;
    stats.current.vertices += count;
    stats.current.triangles += count / 3;
  };

  const removeFar = (fx: number, fz: number) => {
    const keep = quality.radius + KEEP_MARGIN;
    for (const [key, mesh] of chunks.current) {
      const [ci, cj] = key.split(',').map(Number);
      const cx = (ci + 0.5) * CHUNK_SIZE;
      const cz = (cj + 0.5) * CHUNK_SIZE;
      if (Math.hypot(cx - fx, cz - fz) > keep) {
        mesh.parent?.remove(mesh);
        stats.current.vertices -= mesh.geometry.attributes.position.count;
        stats.current.triangles -= mesh.geometry.attributes.position.count / 3;
        mesh.geometry.dispose();
        chunks.current.delete(key);
      }
    }
  };

  const plan = (fx: number, fz: number) => {
    const reach = Math.ceil((quality.radius + CHUNK_SIZE) / CHUNK_SIZE);
    const ci0 = Math.floor(fx / CHUNK_SIZE);
    const cj0 = Math.floor(fz / CHUNK_SIZE);
    const wanted: { ci: number; cj: number; d: number }[] = [];
    for (let dj = -reach; dj <= reach; dj++) {
      for (let di = -reach; di <= reach; di++) {
        const ci = ci0 + di;
        const cj = cj0 + dj;
        const cx = (ci + 0.5) * CHUNK_SIZE;
        const cz = (cj + 0.5) * CHUNK_SIZE;
        if (Math.abs(cx) > WORLD_HALF || Math.abs(cz) > WORLD_HALF) continue;
        const d = Math.hypot(cx - fx, cz - fz);
        if (d > quality.radius + CHUNK_SIZE * 0.5) continue;
        if (!chunks.current.has(`${ci},${cj}`)) wanted.push({ ci, cj, d });
      }
    }
    wanted.sort((a, b) => a.d - b.d);
    queue.current = wanted;
  };

  // The ring around the spawn point is built right away (before the first
  // frame) so the player never stands over a hole; later chunks stream in.
  useEffect(() => {
    const { x, z } = focus();
    plan(x, z);
    const t0 = performance.now();
    for (const { ci, cj } of queue.current) addChunk(ci, cj);
    queue.current = [];
    lastChunk.current = { ci: Math.floor(x / CHUNK_SIZE), cj: Math.floor(z / CHUNK_SIZE) };
    const { vertices, triangles } = stats.current;
    console.log(
      `[terrain] ${chunks.current.size} chunks, ${vertices} vertices, ${triangles} triangles ` +
        `(cell ${quality.cell}, radius ${quality.radius}) built in ${(performance.now() - t0).toFixed(0)} ms`,
    );
    (window as unknown as { __terrainStats?: unknown }).__terrainStats = stats.current;
    readyRef.current = true;
    onReady?.();

    const map = chunks.current;
    return () => {
      for (const mesh of map.values()) {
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
      removeFar(x, z);
    }
    const budget = queue.current.length > 12 ? CHUNKS_PER_FRAME_CATCH_UP : CHUNKS_PER_FRAME;
    for (let k = 0; k < budget && queue.current.length > 0; k++) {
      const next = queue.current.shift()!;
      addChunk(next.ci, next.cj);
    }
  });

  return <group ref={groupRef} />;
};

export default TerrainMesh;
