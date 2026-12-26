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
// meet. What the ground is made of is decided per pixel in the shader
// (groundMaterial below), from the slope, so no colour border follows a
// triangle's edge:
//   - near-flat ground is grass: broad light, dark and mossy patches taken from
//     noise on world position (per vertex, they are far bigger than a cell);
//   - steep ground is grey-brown rock;
//   - the thin, ragged band in between is brown dirt.
// Soft shade round trunk bases, under canopies and at the foot of cliffs is baked into the vertex
// colours' alpha as each chunk is built (TreeShade below). No textures, except the fine grain that
// Ultra adds (GROUND_DETAIL).

import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Vegetation } from '@/app/types/types';
import { useRoomStore } from '@/hooks/useRoomStore';
import { litByOrbs } from '../player/orbLight';
import { DETAIL_FADE, DETAIL_SCALE, detailUniform } from '@/lib/detailTexture';
import { getGraphicsLevel, hasDetailTextures } from '@/lib/graphicsSettings';
import { MAP_HALF_EXTENT, terrainHeight } from '../../../../shared/terrain';
import {
  CANOPY_PLATE_RADIUS,
  CANOPY_PLATE_SCALE,
  CANOPY_PLATE_Y_OFFSET,
  TRUNK_COLLIDER_RADIUS,
} from '../../../../shared/treeConstants';

/** Side of one chunk in world units. */
export const CHUNK_SIZE = 48;
/** The ground mesh stops here, just behind the mountains (a whole number of chunks). */
const WORLD_HALF = Math.ceil((MAP_HALF_EXTENT + 10) / CHUNK_SIZE) * CHUNK_SIZE;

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
// Duller than dirt looks by day: the orbs' warm light pushes it towards orange.
const DIRT = new THREE.Color('#7d5a38');
const ROCK = new THREE.Color('#736c60');

// Slope thresholds (the normal's Y component = cosine of the slope angle).
const GRASS_MIN_NY = 0.82; // under ~35 degrees: green top
const ROCK_MAX_NY = 0.7; // over ~45 degrees: bare cliff face; the thin band between is dirt

/** Deterministic 0..1 hash of an integer cell pair, the same on every rebuild. */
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

/** How far chunk skirts hang below the edge: deeper than any gap between detail levels. */
const SKIRT_DEPTH = 12;
/** Up to this cell size the slope at a corner is read off the neighbouring corners. */
const FINE_CELL = 3;

/** Brightness (linear light) deep in the corner under a tall cliff. */
const CLIFF_SHADE = 0.45;
/** How far off, in slope steps, a cliff still shades the ground. */
const CLIFF_REACH = 3;

/** Brightness 0..1 of ground whose surroundings, `distance` away, rise at most `rise` above it. */
const cliffShade = (rise: number, distance: number) =>
  1 - (1 - CLIFF_SHADE) * smoothstep(0.7, 3.2, rise / distance);

/**
 * One chunk: a grid of shared vertices plus its skirt. `slopeStep` is the
 * distance slopes are measured over; give every level the finest level's cell,
 * so that neighbours of different detail agree on the ground type along their edge.
 */
export function buildChunkGeometry(
  ci: number, cj: number, cell: number, trees: TreeShade | null = null, slopeStep = cell,
): THREE.BufferGeometry {
  const n = Math.round(CHUNK_SIZE / cell);
  const x0 = ci * CHUNK_SIZE;
  const z0 = cj * CHUNK_SIZE;
  const stride = n + 1;
  const gridCount = stride * stride;
  const vertexCount = gridCount + 4 * stride; // the skirt's hem: one per edge corner

  // The one-quad chunks far off are too coarse for shade, and one slope reading
  // per 48 units would be noise: they use their own wide step.
  const far = cell >= CHUNK_SIZE;
  const fromGrid = far || (cell <= FINE_CELL && cell === slopeStep);

  // Heights at the grid corners and a few steps outside them, so corners on the
  // chunk's edge get the same slope and shade as in the chunk next door.
  const apron = !far && fromGrid ? CLIFF_REACH : 1;
  const pad = stride + 2 * apron;
  const padded = new Float32Array(pad * pad);
  for (let j = 0; j < pad; j++) {
    for (let i = 0; i < pad; i++) padded[j * pad + i] = terrainHeight(x0 + (i - apron) * cell, z0 + (j - apron) * cell);
  }

  const near = trees && !far ? treesOver(trees, x0, z0) : [];
  const trunks = cell <= TRUNK_SHADE_MAX_CELL;

  const positions = new Float32Array(vertexCount * 3);
  const colours = new Float32Array(vertexCount * 4);
  const ups = new Float32Array(vertexCount);
  const grass = new THREE.Color();

  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const k = j * stride + i;
      const q = (j + apron) * pad + i + apron;
      const x = x0 + i * cell;
      const z = z0 + j * cell;
      const y = padded[q];
      const step = fromGrid ? cell : slopeStep;
      const west = fromGrid ? padded[q - 1] : terrainHeight(x - step, z);
      const east = fromGrid ? padded[q + 1] : terrainHeight(x + step, z);
      const north = fromGrid ? padded[q - pad] : terrainHeight(x, z - step);
      const south = fromGrid ? padded[q + pad] : terrainHeight(x, z + step);
      // The ground type goes by the slopes either side of the corner, averaged
      // by size: a sharp ridge is level on average, but it is still cliff.
      const steep2 = ((y - west) ** 2 + (y - east) ** 2 + (y - north) ** 2 + (y - south) ** 2) / (2 * step * step);
      ups[k] = 1 / Math.sqrt(1 + steep2);
      grassColour(x, z, grass);
      // Cells bigger than a patch would checker: pull them towards the average.
      if (far) grass.lerp(GRASS_MID, 0.7);
      positions[k * 3] = x; positions[k * 3 + 1] = y; positions[k * 3 + 2] = z;
      colours[k * 4] = grass.r; colours[k * 4 + 1] = grass.g; colours[k * 4 + 2] = grass.b;
      let shade = near.length ? shadeAt(x, y, z, near, trunks) : 1;
      if (!far) {
        const reach = CLIFF_REACH * slopeStep;
        const highest = fromGrid
          ? Math.max(padded[q - apron], padded[q + apron], padded[q - apron * pad], padded[q + apron * pad])
          : Math.max(terrainHeight(x - reach, z), terrainHeight(x + reach, z), terrainHeight(x, z - reach), terrainHeight(x, z + reach));
        shade *= cliffShade(highest - y, reach);
      }
      colours[k * 4 + 3] = shade;
    }
  }

  const index = new Uint16Array((n * n + 4 * n) * 6);
  let t = 0;
  const tri = (a: number, b: number, c: number) => {
    index[t++] = a; index[t++] = b; index[t++] = c;
  };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * stride + i; // corners: a (x, z), b (+x), c (+z), d (both)
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      // Alternate the diagonal so no direction is favoured.
      if (((ci * n + i + cj * n + j) & 1) === 0) {
        tri(a, c, b);
        tri(b, c, d);
      } else {
        tri(a, c, d);
        tri(a, d, b);
      }
    }
  }

  // Skirts: the edge's corners again, SKIRT_DEPTH lower and otherwise the same,
  // so what shows through a crack looks like the ground beside it.
  let hem = gridCount;
  const skirt = (first: number, step: number) => {
    for (let i = 0; i <= n; i++, hem++) {
      const k = first + i * step;
      positions.copyWithin(hem * 3, k * 3, k * 3 + 3);
      positions[hem * 3 + 1] -= SKIRT_DEPTH;
      colours.copyWithin(hem * 4, k * 4, k * 4 + 4);
      ups[hem] = ups[k];
      if (i < n) {
        tri(k, k + step, hem);
        tri(k + step, hem + 1, hem);
      }
    }
  };
  skirt(0, 1);
  skirt(n * stride, 1);
  skirt(0, stride);
  skirt(n, stride);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 4)); // grass colour, baked shade
  geometry.setAttribute('groundUp', new THREE.BufferAttribute(ups, 1)); // 1 = level, 0 = sheer
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  geometry.computeBoundingBox();
  return geometry;
}

// ── Material ──────────────────────────────────────────────────────────────────

const glslColour = (c: THREE.Color) => `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;

/** World units one copy of the Ultra textures covers. */
const DETAIL_SIZE = 9;

const GROUND_HEAD = /* glsl */ `
  varying vec3 vGroundPos;
  varying float vGroundUp;
  float groundHash(ivec2 p) {
    uvec2 q = uvec2(p) * uvec2(1597334673u, 3812015801u);
    uint h = (q.x ^ q.y) * 1597334673u;
    return float(h >> 8) / 16777216.0;
  }
  float groundNoise(vec2 p) {
    ivec2 i = ivec2(floor(p));
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(groundHash(i), groundHash(i + ivec2(1, 0)), f.x),
      mix(groundHash(i + ivec2(0, 1)), groundHash(i + ivec2(1, 1)), f.x), f.y);
  }
`;
// vColor is the grass patch colour, with the baked shade in its alpha.
const GROUND_COLOUR = /* glsl */ `
  // Height is mixed in so the noise does not smear down cliffs.
  vec2 groundAt = vGroundPos.xz + vGroundPos.y * vec2(0.73, 0.61);
  float groundRough = 0.65 * groundNoise(groundAt / 2.7) + 0.35 * groundNoise(groundAt / 0.9) - 0.5;
  float up = vGroundUp + groundRough * 0.14;
  float groundRock = 1.0 - smoothstep(${(ROCK_MAX_NY - 0.03).toFixed(3)}, ${(ROCK_MAX_NY + 0.03).toFixed(3)}, up);
  float groundGrass = smoothstep(${(GRASS_MIN_NY - 0.025).toFixed(3)}, ${(GRASS_MIN_NY + 0.025).toFixed(3)}, up);
  diffuseColor.rgb = mix(mix(${glslColour(DIRT)}, ${glslColour(ROCK)}, groundRock), vColor.rgb, groundGrass);
  diffuseColor.rgb *= vColor.a * (1.0 + groundRough * 0.22);
`;
// Ultra only, after GROUND_COLOUR and with its weights. Grass and mud lie flat;
// stone is projected from the sides, so it does not stretch down cliffs.
// Gradients are taken outside the branches, where they are always defined.
const GROUND_DETAIL = /* glsl */ `
  {
    vec3 at = vGroundPos / ${DETAIL_SIZE.toFixed(1)};
    vec3 across = dFdx(at);
    vec3 down = dFdy(at);
    float fade = ${DETAIL_FADE};
    if (fade < 1.0) {
      float grain = 0.0;
      float flatPart = max(groundGrass, 1.0 - groundRock);
      if (flatPart > 0.0) {
        vec4 lying = textureGrad(detailMap, at.xz, across.xz, down.xz);
        grain = mix(lying.a, lying.g, groundGrass);
      }
      float stonePart = groundRock * (1.0 - groundGrass);
      if (stonePart > 0.0) {
        vec3 facing = normalize(cross(across, down));
        vec2 side = facing.xz * facing.xz;
        side *= side;
        side /= side.x + side.y;
        float stone = side.x * textureGrad(detailMap, at.zy, across.zy, down.zy).b
          + side.y * textureGrad(detailMap, at.xy, across.xy, down.xy).b;
        grain = mix(grain, stone, stonePart);
      }
      diffuseColor.rgb *= mix(grain * ${DETAIL_SCALE}, 1.0, fade);
    }
  }
`;
function groundMaterial(): THREE.MeshLambertMaterial {
  const detail = hasDetailTextures(getGraphicsLevel()) ? detailUniform() : null;
  const material = litByOrbs(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide }));
  const addOrbs = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    addOrbs.call(material, shader, renderer);
    // Chunks are built in world coordinates and never moved.
    shader.vertexShader = `attribute float groundUp;\nvarying vec3 vGroundPos;\nvarying float vGroundUp;\n${shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvGroundPos = position;\nvGroundUp = groundUp;',
    )}`;
    if (detail) shader.uniforms.detailMap = detail;
    shader.fragmentShader = (detail ? 'uniform sampler2D detailMap;\n' : '') + GROUND_HEAD + shader.fragmentShader.replace(
      '#include <color_fragment>', GROUND_COLOUR + (detail ? GROUND_DETAIL : ''),
    );
  };
  material.customProgramCacheKey = () => (detail ? 'ground-detail' : 'ground');
  return material;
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

  const material = useMemo(groundMaterial, []);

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
    const geometry = buildChunkGeometry(ci, cj, levels[level].cell, shadeRef.current, levels[0].cell);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.matrixAutoUpdate = false;
    mesh.userData.kind = 'terrain';
    group.add(mesh);
    const count = geometry.attributes.position.count;
    stats.current.vertices += count;
    stats.current.triangles += geometry.index!.count / 3;
    if (old) {
      group.remove(old.mesh);
      const oldCount = old.mesh.geometry.attributes.position.count;
      stats.current.vertices -= oldCount;
      stats.current.triangles -= old.mesh.geometry.index!.count / 3;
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
