/**
 * Proves the terrain is walkable: samples the whole map on a grid, flood-fills
 * under the same climb limit the player and bots obey (shared/terrain.ts
 * MAX_WALK_SLOPE), and reports how much walkable ground is one connected region.
 *
 * Run (from server/):
 *   npm run check:terrain                    # report; exit 1 if it fails
 *   npm run check:terrain -- --repair        # also print RAMP_GATES that join any islands
 *   npm run check:terrain -- --ppm map.ppm   # also write a debug picture
 *   (--cell N: grid spacing in world units, default 1)
 *
 * Passes if >= 95% of walkable area is one region and there is no cliff-locked
 * island (a separate region of >= MIN_ISLAND_AREA).
 */
import { writeFileSync } from 'fs';
import {
  MAX_WALK_SLOPE,
  MAX_WALK_SLOPE_DEG,
  RAMP_GATES,
  TERRACE_STEP,
  isGentleGround,
  terrainHeight,
  terrainSample,
} from '../../shared/terrain';

const HALF = 1000; // flood over the whole ground mesh (the mountain wall is at 1000)
const PLAY_HALF = 800; // the playable map the percentages and islands are reported for
const MIN_ISLAND_AREA = 400; // world units^2: a 20x20 patch is big enough to matter
const REQUIRED_FRACTION = 0.95;

const argv = process.argv.slice(2);
const argValue = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const CELL = Number(argValue('--cell') ?? 1);
const ppmPath = argValue('--ppm');
const repair = argv.includes('--repair');

const N = Math.floor((HALF * 2) / CELL) + 1;
const worldX = (i: number) => -HALF + i * CELL;
const inPlay = (i: number, j: number) => Math.abs(worldX(i)) <= PLAY_HALF && Math.abs(worldX(j)) <= PLAY_HALF;
const area = (cells: number) => cells * CELL * CELL;

interface Region { root: number; cells: number; sx: number; sz: number; sh: number; minH: number; maxH: number }
interface Analysis {
  heights: Float32Array;
  standable: Uint8Array;
  find: (a: number) => number;
  sorted: Region[];
  main: Region;
  islands: Region[];
  specks: Region[];
  standableCount: number;
  minH: number;
  maxH: number;
  sampleMs: number;
}

function analyse(): Analysis {
  const t0 = Date.now();
  const heights = new Float32Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) heights[j * N + i] = terrainHeight(worldX(i), worldX(j));
  }
  const sampleMs = Date.now() - t0;

  // A node is standable if the ground around it is not steeper than the limit.
  const at = (i: number, j: number) => heights[j * N + i];
  const standable = new Uint8Array(N * N);
  let standableCount = 0;
  let minH = Infinity;
  let maxH = -Infinity;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const h = at(i, j);
      if (inPlay(i, j)) {
        minH = Math.min(minH, h);
        maxH = Math.max(maxH, h);
      }
      const gx = (at(Math.min(N - 1, i + 1), j) - at(Math.max(0, i - 1), j)) / (2 * CELL);
      const gz = (at(i, Math.min(N - 1, j + 1)) - at(i, Math.max(0, j - 1))) / (2 * CELL);
      if (Math.hypot(gx, gz) <= MAX_WALK_SLOPE) {
        standable[j * N + i] = 1;
        if (inPlay(i, j)) standableCount++;
      }
    }
  }

  // Union-find over standable nodes joined by edges that obey the climb limit.
  const parent = new Int32Array(N * N);
  for (let k = 0; k < parent.length; k++) parent[k] = k;
  const find = (a: number): number => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  const NEIGHBOURS: [number, number][] = [[1, 0], [0, 1], [1, 1], [1, -1]];
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * N + i;
      if (!standable[a]) continue;
      for (const [di, dj] of NEIGHBOURS) {
        const ni = i + di;
        const nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
        const b = nj * N + ni;
        if (!standable[b]) continue;
        if (Math.abs(heights[a] - heights[b]) <= MAX_WALK_SLOPE * Math.hypot(di, dj) * CELL) {
          const ra = find(a);
          const rb = find(b);
          if (ra !== rb) parent[ra] = rb;
        }
      }
    }
  }

  const regions = new Map<number, Region>();
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * N + i;
      if (!standable[a] || !inPlay(i, j)) continue;
      const r = find(a);
      let reg = regions.get(r);
      if (!reg) regions.set(r, (reg = { root: r, cells: 0, sx: 0, sz: 0, sh: 0, minH: Infinity, maxH: -Infinity }));
      reg.cells++;
      reg.sx += worldX(i);
      reg.sz += worldX(j);
      reg.sh += heights[a];
      reg.minH = Math.min(reg.minH, heights[a]);
      reg.maxH = Math.max(reg.maxH, heights[a]);
    }
  }
  const sorted = [...regions.values()].sort((a, b) => b.cells - a.cells);
  return {
    heights, standable, find, sorted, main: sorted[0],
    islands: sorted.slice(1).filter((r) => area(r.cells) >= MIN_ISLAND_AREA),
    specks: sorted.slice(1).filter((r) => area(r.cells) < MIN_ISLAND_AREA),
    standableCount, minH, maxH, sampleMs,
  };
}

/**
 * For one island, the closest (island cell, main-region cell) pair, so a ramp
 * gate can be dropped between them. Skips pairs inside an existing gate so
 * repeated attempts try somewhere new.
 */
function findGateSite(an: Analysis, island: Region): [number, number, number] | null {
  const REACH = Math.ceil(70 / CELL);
  let best: { d: number; x: number; z: number } | null = null;
  for (let j = 1; j < N - 1; j++) {
    for (let i = 1; i < N - 1; i++) {
      const a = j * N + i;
      if (!an.standable[a] || !inPlay(i, j) || an.find(a) !== island.root) continue;
      // Only boundary cells of the island can be nearest to something else.
      let boundary = false;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const b = (j + dj) * N + (i + di);
        if (!an.standable[b] || an.find(b) !== island.root) boundary = true;
      }
      if (!boundary) continue;
      for (let dj = -REACH; dj <= REACH; dj++) {
        for (let di = -REACH; di <= REACH; di++) {
          const ni = i + di;
          const nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
          const b = nj * N + ni;
          if (!an.standable[b] || an.find(b) !== an.main.root) continue;
          // A ramp can only bridge neighbouring levels.
          if (Math.abs(an.heights[a] - an.heights[b]) > TERRACE_STEP * 1.2) continue;
          const d = Math.hypot(di, dj) * CELL;
          const mx = worldX(i) + (di * CELL) / 2;
          const mz = worldX(j) + (dj * CELL) / 2;
          if (RAMP_GATES.some(([gx, gz, gr]) => Math.hypot(gx - mx, gz - mz) < gr)) continue;
          if (!best || d < best.d) best = { d, x: mx, z: mz };
        }
      }
    }
  }
  return best ? [Math.round(best.x), Math.round(best.z), 20] : null;
}

let an = analyse();
if (repair) {
  for (let pass = 0; pass < 12 && an.islands.length > 0; pass++) {
    let added = 0;
    for (const island of an.islands) {
      const gate = findGateSite(an, island);
      if (gate) {
        RAMP_GATES.push(gate);
        added++;
      }
    }
    if (added === 0) break;
    an = analyse();
  }
  console.log('// Paste into shared/terrain.ts:');
  console.log('export const RAMP_GATES: [number, number, number][] = [');
  for (const g of RAMP_GATES) console.log(`  [${g[0]}, ${g[1]}, ${g[2]}],`);
  console.log('];\n');
}

const { heights, standable, find, sorted, main, islands, specks, standableCount, minH, maxH } = an;
const fraction = main.cells / standableCount;

// How the standable ground splits across the terrace levels.
const levelCells = new Map<number, { total: number; inMain: number }>();
for (let j = 0; j < N; j++) {
  for (let i = 0; i < N; i++) {
    const a = j * N + i;
    if (!standable[a] || !inPlay(i, j)) continue;
    const level = Math.round(heights[a] / TERRACE_STEP);
    let l = levelCells.get(level);
    if (!l) levelCells.set(level, (l = { total: 0, inMain: 0 }));
    l.total++;
    if (find(a) === main.root) l.inMain++;
  }
}

console.log(`Terrain connectivity (cell ${CELL}, ${N}x${N} nodes flooded over x,z in +-${HALF}, reported for +-${PLAY_HALF}; sampled in ${an.sampleMs} ms)`);
console.log(`  climb limit: ${MAX_WALK_SLOPE_DEG} deg (rise/run ${MAX_WALK_SLOPE.toFixed(3)}), terrace step ${TERRACE_STEP}, ${RAMP_GATES.length} authored ramp gate(s)`);
console.log(`  height range: ${minH.toFixed(1)} .. ${maxH.toFixed(1)}`);
console.log(`  standable (not cliff): ${((100 * standableCount * CELL * CELL) / (2 * PLAY_HALF) ** 2).toFixed(1)}% of the map`);
console.log(`  regions: ${sorted.length} (main + ${islands.length} island(s) >= ${MIN_ISLAND_AREA} u^2 + ${specks.length} speck(s) smaller)`);
console.log(`  MAIN REGION: ${(fraction * 100).toFixed(2)}% of walkable area (${area(main.cells).toFixed(0)} u^2), heights ${main.minH.toFixed(1)}..${main.maxH.toFixed(1)}`);
for (const r of islands) {
  console.log(`  ISLAND: ${area(r.cells).toFixed(0)} u^2 at (${(r.sx / r.cells).toFixed(0)}, ${(r.sz / r.cells).toFixed(0)}) height ${(r.sh / r.cells).toFixed(1)}`);
}
if (specks.length) {
  const speckArea = specks.reduce((n, r) => n + area(r.cells), 0);
  console.log(`  specks: ${specks.length} regions totalling ${speckArea.toFixed(0)} u^2 (largest ${area(specks[0].cells).toFixed(0)} u^2) - cliff-edge slivers`);
}
console.log('  per level (rounded to nearest plateau): standable area, share in the main region');
for (const [level, l] of [...levelCells.entries()].sort((a, b) => a[0] - b[0])) {
  console.log(`    level ${String(level).padStart(2)} (y~${String(level * TERRACE_STEP).padStart(4)}): ${String(area(l.total).toFixed(0)).padStart(8)} u^2, ${((100 * l.inMain) / l.total).toFixed(1)}% connected`);
}

// Spawn suitability near the origin (where spawns are drawn from).
let gentle = 0;
let tried = 0;
for (let x = -100; x <= 100; x += 5) {
  for (let z = -100; z <= 100; z += 5) {
    tried++;
    if (isGentleGround(x, z)) gentle++;
  }
}
console.log(`  spawn square (+-100): ${gentle} of ${tried} sampled points are gentle ground`);

let sumRamp = 0;
let sumTrough = 0;
let samples = 0;
for (let x = -PLAY_HALF; x <= PLAY_HALF; x += 8) {
  for (let z = -PLAY_HALF; z <= PLAY_HALF; z += 8) {
    const s = terrainSample(x, z);
    sumRamp += s.ramp > 0.5 ? 1 : 0;
    sumTrough += s.trough > 0.5 ? 1 : 0;
    samples++;
  }
}
console.log(`  ramp zones: ${((100 * sumRamp) / samples).toFixed(1)}% of the map, trough floors: ${((100 * sumTrough) / samples).toFixed(1)}%`);

if (ppmPath) {
  // Debug picture: green = main region (brighter = higher), red = cliff, magenta = island/speck.
  const px = Buffer.alloc(N * N * 3);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * N + i;
      const o = a * 3;
      const v = Math.max(0, Math.min(255, Math.round(((heights[a] - minH) / (maxH - minH)) * 200 + 30)));
      if (!standable[a]) {
        px[o] = 200; px[o + 1] = 40; px[o + 2] = 40;
      } else if (find(a) === main.root) {
        px[o] = v * 0.5; px[o + 1] = v; px[o + 2] = v * 0.5;
      } else {
        px[o] = 255; px[o + 1] = 0; px[o + 2] = 255;
      }
    }
  }
  writeFileSync(ppmPath, Buffer.concat([Buffer.from(`P6\n${N} ${N}\n255\n`), px]));
  console.log(`  wrote ${ppmPath}`);
}

const ok = fraction >= REQUIRED_FRACTION && islands.length === 0;
console.log(
  ok
    ? `PASS: ${(fraction * 100).toFixed(2)}% >= ${REQUIRED_FRACTION * 100}% of walkable area is one connected region, no cliff-locked islands`
    : `FAIL: ${(fraction * 100).toFixed(2)}% connected, ${islands.length} island(s)`,
);
process.exit(ok ? 0 : 1);
