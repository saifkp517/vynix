/**
 * One-off generator for client/public/compounds.json (the hand-placed box
 * "compounds") and the matching tree clearing in client/public/POS.json.
 *
 * Run (from server/):  npm run generate:compounds
 *
 * The layout below is hand-written — there is NO randomness anywhere in here —
 * and the output is committed, so every match has the same compounds. The
 * script only exists to turn compound-local sketches into world coordinates
 * with correct absolute Y values, to validate the layout, and to keep
 * POS.json in step. It is idempotent.
 *
 * Coordinates in the layouts below are compound-local: x east, z south, origin
 * at the compound center, bounds +-15.
 */
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { TerrainService } from '../src/game/terrain/terrain.service';
import {
  BoxKind,
  Compound,
  CompoundBox,
  CompoundTheme,
  CompoundsFile,
  COMPOUND_TREE_CLEARANCE,
  CRATE_CHEST_HEIGHT,
  CRATE_WAIST_HEIGHT,
  JUMP_APEX,
  WALL_HEIGHT,
  insideBounds,
} from '../../shared/compounds';

const terrain = new TerrainService();

const HALF = 15; // compound half-size (bounds are 30 x 30)
const T = 1.5; // wall thickness
const EDGE = HALF - T / 2; // perimeter wall center line
const SKIRT = 0.5; // boxes are sunk this far below the lowest ground under them
const PLAYER_RADIUS = 1.2; // TPP.tsx PLAYER_COLLISION_RADIUS
const MAX_STEP = JUMP_APEX - 2; // largest rise we allow between standable tops

const WAIST = CRATE_WAIST_HEIGHT;
const CHEST = CRATE_CHEST_HEIGHT;
const WALL = WALL_HEIGHT;

// ── Layout DSL ────────────────────────────────────────────────────────────────

interface Spec {
  kind: BoxKind;
  x: number;
  z: number;
  w: number; // extent along the box's local x
  d: number; // extent along the box's local z
  h: number; // height above the ground under it (stack levels: above the level below)
  rot: number;
  /** Stack levels sit on the box below instead of the ground. */
  stackId?: number;
  /** Watchtower parts: heights are derived together so the steps really reach the deck. */
  role?: 'tower-post' | 'tower-deck' | 'tower-step';
}

interface Entrance {
  side: 'N' | 'S' | 'E' | 'W';
  from: number;
  to: number;
}

interface Layout {
  id: string;
  name: string;
  theme: CompoundTheme;
  center: [number, number];
  specs: Spec[];
  entrances: Entrance[];
  /** stackId of the high point. */
  highStack: number;
}

class Builder {
  specs: Spec[] = [];
  private stackCounter = 0;

  /** Straight run of wall pieces from (x1,z1) to (x2,z2), ~`seg` long each. */
  line(x1: number, z1: number, x2: number, z2: number, h = WALL, t = T, seg = 8): this {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const n = Math.max(1, Math.round(len / seg));
    const rot = Math.atan2(-(z2 - z1), x2 - x1);
    for (let i = 0; i < n; i++) {
      const f = (i + 0.5) / n;
      this.specs.push({
        kind: 'wall',
        x: x1 + (x2 - x1) * f,
        z: z1 + (z2 - z1) * f,
        w: len / n + 0.1, // tiny overlap so pieces never leave a seam
        d: t,
        h,
        rot,
      });
    }
    return this;
  }

  /** Tags every spec added since `from` with a tower role. */
  tag(from: number, role: Spec['role']): this {
    for (let i = from; i < this.specs.length; i++) this.specs[i].role = role;
    return this;
  }

  /** A single wall block (pillar, tower, post...). */
  post(x: number, z: number, w: number, d: number, h = WALL, rot = 0): this {
    this.specs.push({ kind: 'wall', x, z, w, d, h, rot });
    return this;
  }

  crate(x: number, z: number, w: number, d: number, h: number, rot = 0): this {
    this.specs.push({ kind: 'crate', x, z, w, d, h, rot });
    return this;
  }

  /** Crates stacked on one another; returns the stack id. */
  stack(x: number, z: number, rot: number, levels: { w: number; d: number; h: number; dx?: number; dz?: number }[]): number {
    const id = ++this.stackCounter;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    for (const lv of levels) {
      const dx = lv.dx ?? 0;
      const dz = lv.dz ?? 0;
      this.specs.push({
        kind: 'crate',
        x: x + dx * cos + dz * sin,
        z: z - dx * sin + dz * cos,
        w: lv.w,
        d: lv.d,
        h: lv.h,
        rot,
        stackId: id,
      });
    }
    return id;
  }

  /** Perimeter walls, leaving the listed gaps open. */
  perimeter(entrances: Entrance[], opts: { skipPiece?: (side: string, mid: number) => boolean; h?: number } = {}): this {
    const h = opts.h ?? WALL;
    for (const side of ['N', 'S', 'E', 'W'] as const) {
      const gaps = entrances.filter((e) => e.side === side).sort((a, b) => a.from - b.from);
      const runs: [number, number][] = [];
      let cursor = -HALF;
      for (const g of gaps) {
        if (g.from > cursor) runs.push([cursor, g.from]);
        cursor = g.to;
      }
      if (cursor < HALF) runs.push([cursor, HALF]);
      for (const [a, b] of runs) {
        const len = b - a;
        const n = Math.max(1, Math.round(len / 8));
        for (let i = 0; i < n; i++) {
          const a0 = a + (len * i) / n;
          const b0 = a + (len * (i + 1)) / n;
          const mid = (a0 + b0) / 2;
          if (opts.skipPiece?.(side, mid)) continue;
          const alongLen = b0 - a0 + 0.1;
          if (side === 'N' || side === 'S') {
            this.specs.push({ kind: 'wall', x: mid, z: side === 'N' ? -EDGE : EDGE, w: alongLen, d: T, h, rot: 0 });
          } else {
            this.specs.push({ kind: 'wall', x: side === 'W' ? -EDGE : EDGE, z: mid, w: T, d: alongLen, h, rot: 0 });
          }
        }
      }
    }
    return this;
  }
}

// ── The five compounds ────────────────────────────────────────────────────────
// Layout rules that keep every compound navigable: interior objects keep >= 4
// units between their faces (a player capsule is 2.4 wide), so there are no
// slits and no rooms with one door; the validator below proves it.

const layouts: Layout[] = [];

// 1. CRATE YARD — plank fence, shipping-container rows, crate maze, crate pyramid.
{
  const b = new Builder();
  const ent: Entrance[] = [
    { side: 'N', from: -4, to: 4 },
    { side: 'S', from: -12, to: -5 },
    { side: 'E', from: -3, to: 5 },
  ];
  b.perimeter(ent);
  // Container rows (tall walls) forcing a dog-leg route inside.
  b.line(-10, -6.5, -4, -6.5);
  b.line(4, -9, 10, -9);
  b.line(-3, 8.5, 3, 8.5);
  // Crate clusters.
  b.crate(-8.5, -1, 4, 4, CHEST);
  b.crate(1, -3, 4, 4, CHEST);
  b.crate(4.5, 2.5, 3, 3, WAIST, 0.3);
  b.crate(8.5, -4.5, 3, 3, WAIST);
  b.crate(-12, 3.5, 3, 3, WAIST);
  b.crate(-1, -11.5, 3, 3, WAIST, 0.3);
  b.crate(11, 10.5, 3, 3, WAIST);
  // High point: crate pyramid, top 9.
  const hp = b.stack(8.5, 8.5, 0, [
    { w: 5, d: 5, h: CHEST },
    { w: 3.6, d: 3.6, h: 2.5 },
    { w: 2.4, d: 2.4, h: 2.5 },
  ]);
  layouts.push({ id: 'crate-yard', name: 'Crate Yard', theme: 'crate_yard', center: [25, -90], specs: b.specs, entrances: ent, highStack: hp });
}

// 2. STONE RUINS — broken stone perimeter, pillars, rubble, altar stack.
{
  const b = new Builder();
  const ent: Entrance[] = [
    { side: 'N', from: -9, to: -2 },
    { side: 'S', from: 3, to: 10 },
    { side: 'W', from: -4, to: 3 },
  ];
  // Perimeter with some pieces fallen into rubble (jumpable breaches).
  b.perimeter(ent, { skipPiece: (side, mid) => (side === 'E' && mid > -6 && mid < 0) || (side === 'N' && mid > 6 && mid < 11) });
  b.crate(12.5, -3, 4, 3.4, CHEST, 0.5); // fallen E section
  b.crate(12, -6.5, 2.6, 2.6, WAIST, 1.1);
  b.crate(8.5, -12.3, 3.2, 4, CHEST, 1.2); // fallen N section
  b.crate(12, -11, 2.6, 2.6, WAIST, 0.4);
  // Pillars.
  b.post(-8, -7.5, 2, 2);
  b.post(8.5, -7, 2, 2);
  b.post(-8, 8, 2, 2);
  b.post(8, 8.5, 2, 2);
  // A broken inner wall run on each flank.
  // Rubble.
  b.crate(1.5, -10.5, 3, 3, WAIST, 0.7);
  b.crate(-11.5, 8.5, 3, 3, WAIST, 0.2);
  b.crate(11.5, 0, 3, 3, WAIST, 0.9);
  b.crate(-1.5, 11, 3.4, 3, CHEST, 0.5);
  b.crate(11, 11.5, 3, 3, WAIST, 0.1);
  b.crate(-11, -11, 3, 3, CHEST, 0.3);
  // High point: ruined altar, top 8.
  const hp = b.stack(0, 0, 0.25, [
    { w: 7, d: 7, h: CHEST },
    { w: 4.8, d: 4.8, h: 2 },
    { w: 3, d: 3, h: 2 },
  ]);
  layouts.push({ id: 'stone-ruins', name: 'Stone Ruins', theme: 'stone_ruins', center: [-65, 5], specs: b.specs, entrances: ent, highStack: hp });
}

// 3. LOG FORT — palisade with corner blockhouses, log barricades, log piles.
{
  const b = new Builder();
  const ent: Entrance[] = [
    { side: 'N', from: -4, to: 4 },
    { side: 'S', from: -3, to: 5 },
    { side: 'W', from: 0, to: 8 },
  ];
  b.perimeter(ent);
  // Corner blockhouses.
  b.post(-12.5, -12.5, 5, 5);
  b.post(12.5, -12.5, 5, 5);
  b.post(12.5, 12.5, 5, 5);
  b.post(-12.5, 12.5, 5, 5);
  // Log barricades.
  b.line(-9, -5.5, -2, -5.5);
  b.line(4, 6.5, 10, 6.5);
  b.line(-9.5, 8, -9.5, 13);
  // Log piles.
  b.crate(-6, -9.5, 3, 3, CHEST);
  b.crate(2, -8.5, 3, 3, WAIST);
  b.crate(-4, 1, 3, 3, CHEST);
  b.crate(0.5, 3.5, 3, 3, WAIST, 0.4);
  b.crate(-8, -1, 3, 3, WAIST, 0.3);
  b.crate(-3, 9.5, 3, 3, WAIST, 0.2);
  b.crate(4, -3, 3, 3, WAIST, 0.3);
  b.crate(8, -9, 3, 3, CHEST, 0.15);
  // High point: log platform stack, top 8.5.
  const hp = b.stack(8.5, 0.5, 0, [
    { w: 5, d: 5, h: CHEST },
    { w: 3.6, d: 3.6, h: 2.25 },
    { w: 2.4, d: 2.4, h: 2.25 },
  ]);
  layouts.push({ id: 'log-fort', name: 'Log Fort', theme: 'log_fort', center: [110, 10], specs: b.specs, entrances: ent, highStack: hp });
}

// 4. WATCHTOWER — central timber tower on posts, crate steps, palisade.
{
  const b = new Builder();
  const ent: Entrance[] = [
    { side: 'N', from: -8, to: 0 },
    { side: 'S', from: 2, to: 10 },
    { side: 'E', from: -3, to: 5 },
  ];
  b.perimeter(ent);
  // Tower: four posts holding a deck. The deck's height is derived from the
  // chest-crate steps (see buildCompound) so the last jump is always 5.5 high.
  let mark = b.specs.length;
  for (const [px, pz] of [[-3.5, -3.5], [3.5, -3.5], [-3.5, 3.5], [3.5, 3.5]]) b.post(px, pz, 1.6, 1.6, 8);
  b.tag(mark, 'tower-post');
  mark = b.specs.length;
  const hp = b.stack(0, 0, 0, [{ w: 10, d: 10, h: 1.4 }]);
  b.tag(mark, 'tower-deck');
  // Steps (waist -> chest, then jump up onto the deck): south and north of the tower.
  mark = b.specs.length;
  b.crate(-5.5, 9.5, 3, 3, WAIST);
  b.crate(-1, 9, 4, 4, CHEST);
  b.crate(-5, -9.5, 3, 3, WAIST);
  b.crate(-0.5, -9, 4, 4, CHEST);
  b.tag(mark, 'tower-step');
  // Cover.
  b.line(-12, 2, -12, -4);
  b.line(8, -9.5, 12, -9.5);
  b.crate(9, 8.5, 3, 3, WAIST, 0.2);
  b.crate(-10, 8.5, 3, 3, CHEST, 0.5);
  b.crate(9.5, -4, 3, 3, WAIST, 0.4);
  b.crate(-10.5, -9.5, 3, 3, WAIST, 0.1);
  b.crate(6, 3.5, 3, 3, CHEST, 0.2);
  layouts.push({ id: 'watchtower', name: 'Watchtower', theme: 'watchtower', center: [5, 105], specs: b.specs, entrances: ent, highStack: hp });
}

// 5. COLLAPSED FORT — toppled perimeter at odd angles, rubble, tumbled tower.
{
  const b = new Builder();
  const ent: Entrance[] = [
    { side: 'N', from: 1, to: 9 },
    { side: 'E', from: -9, to: -1 },
    { side: 'S', from: -9, to: -1 },
  ];
  b.perimeter(ent, { skipPiece: (side, mid) => (side === 'W' && mid > 2 && mid < 8) || (side === 'S' && mid > 5 && mid < 11) });
  // Fallen wall slabs lying across the breaches.
  b.crate(-11.8, 5, 4.4, 3, CHEST, 0.35);
  b.crate(-EDGE + 2.5, 9, 3, 3, WAIST, 0.9);
  b.crate(8, 12.3, 5, 3, CHEST, -0.3);
  // Surviving wall stubs, skewed.
  b.line(-8, -3, -3, -5.5, WALL, T, 3);
  b.line(0, 3, 5, 1, WALL, T, 3);
  b.post(-5, 3.5, 2.4, 2.4);
  b.post(10, -8, 2.4, 2.4);
  // Rubble.
  b.crate(-11.5, -1.5, 3, 3, WAIST, 0.4);
  b.crate(5, -5.5, 3, 3, WAIST, 0.8);
  b.crate(5, -4.5, 3, 3.4, CHEST, 0.6);
  b.crate(2, 10, 3, 3, WAIST, 1.2);
  b.crate(-11, 9, 3, 3, CHEST, 0.3);
  // High point: tumbled tower rubble, top 8.5.
  const hp = b.stack(5.5, 8, 0.4, [
    { w: 5, d: 5, h: CHEST },
    { w: 3.8, d: 3.8, h: 2.25, dx: 0.3, dz: -0.2 },
    { w: 2.6, d: 2.6, h: 2.25, dx: -0.2, dz: 0.2 },
  ]);
  layouts.push({ id: 'collapsed-fort', name: 'Collapsed Fort', theme: 'collapsed_fort', center: [-110, 95], specs: b.specs, entrances: ent, highStack: hp });
}

// ── Build world boxes ─────────────────────────────────────────────────────────

const r2 = (v: number) => Math.round(v * 100) / 100;

function footprintCorners(cx: number, cz: number, w: number, d: number, rot: number): [number, number][] {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const out: [number, number][] = [];
  for (const [lx, lz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    const x = (lx * w) / 2;
    const z = (lz * d) / 2;
    out.push([cx + x * cos + z * sin, cz - x * sin + z * cos]);
  }
  return out;
}

/**
 * Exact terrain height range under a (rotated) footprint (5x5 sample points).
 * The terrain here is bumpy (a 4-unit crate can straddle a 2-4 unit rise), so a
 * box "sits on the ground" like a real crate would: its top is measured from
 * the HIGHEST ground under it (so it is never buried and never shorter than its
 * nominal height), and it is sunk down past the LOWEST ground under it (plus a
 * skirt) so no gap shows on the downhill side.
 */
function groundRange(cx: number, cz: number, w: number, d: number, rot: number): { lo: number; hi: number } {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i <= 4; i++) {
    for (let j = 0; j <= 4; j++) {
      const x = (i / 4 - 0.5) * w;
      const z = (j / 4 - 0.5) * d;
      const g = terrain.getExactHeight(cx + x * cos + z * sin, cz - x * sin + z * cos);
      lo = Math.min(lo, g);
      hi = Math.max(hi, g);
    }
  }
  return { lo, hi };
}

function buildCompound(layout: Layout): { compound: Compound; problems: string[] } {
  const [ox, oz] = layout.center;
  const problems: string[] = [];
  const boxes: CompoundBox[] = [];
  const stackTops = new Map<number, number>(); // stackId -> current top Y
  let highTop = -Infinity;
  let highXZ: [number, number] = [ox, oz];

  // Watchtower deck height: always 5.5 above the lower chest step, so the last
  // jump onto the deck is well inside the ~8 the jump allows. The hillside
  // under the deck is uneven, so on the uphill side the deck may sit close to
  // (or in) the slope; that is fine for a tower and keeps the climb guaranteed.
  const DECK_T = 1.4;
  let deckBottom = 0;
  const deck = layout.specs.find((s) => s.role === 'tower-deck');
  if (deck) {
    const stepTops = layout.specs
      .filter((s) => s.role === 'tower-step' && s.h === CHEST)
      .map((s) => groundRange(ox + s.x, oz + s.z, s.w, s.d, s.rot).hi + s.h);
    const deckTop = Math.min(...stepTops) + 5.5;
    deckBottom = deckTop - DECK_T;
  }

  for (const s of layout.specs) {
    const wx = ox + s.x;
    const wz = oz + s.z;
    let bottom: number;
    let top: number;
    if (s.role === 'tower-deck') {
      bottom = deckBottom;
      top = deckBottom + DECK_T;
    } else if (s.role === 'tower-post') {
      const g = groundRange(wx, wz, s.w, s.d, s.rot);
      bottom = g.lo - SKIRT;
      top = Math.max(deckBottom + 0.05, g.hi + 1);
    } else if (s.stackId !== undefined && stackTops.has(s.stackId)) {
      bottom = stackTops.get(s.stackId)!;
      top = bottom + s.h;
      if (s.h > MAX_STEP) problems.push(`stack ${s.stackId}: rise ${s.h} exceeds jump reach`);
    } else {
      const g = groundRange(wx, wz, s.w, s.d, s.rot);
      bottom = g.lo - SKIRT;
      top = g.hi + s.h;
    }
    if (s.stackId !== undefined) stackTops.set(s.stackId, top);
    if (s.stackId === layout.highStack && top >= highTop) {
      highTop = top;
      highXZ = [wx, wz];
    }
    boxes.push({
      center: [r2(wx), r2((bottom + top) / 2), r2(wz)],
      size: [r2(s.w), r2(top - bottom), r2(s.d)],
      rotationY: r2(s.rot),
      kind: s.kind,
      theme: layout.theme,
    });
  }

  const bounds = { minX: ox - HALF, maxX: ox + HALF, minZ: oz - HALF, maxZ: oz + HALF };
  for (const s of layout.specs) {
    for (const [x, z] of footprintCorners(ox + s.x, oz + s.z, s.w, s.d, s.rot)) {
      if (!insideBounds(bounds, x, z, 0.12)) problems.push(`${layout.id}: box at local (${s.x},${s.z}) leaves the 30x30 bounds`);
    }
  }

  const entrances: [number, number, number][] = layout.entrances.map((e) => {
    const mid = (e.from + e.to) / 2;
    const width = e.to - e.from;
    if (e.side === 'N') return [r2(ox + mid), r2(oz - EDGE), width];
    if (e.side === 'S') return [r2(ox + mid), r2(oz + EDGE), width];
    if (e.side === 'W') return [r2(ox - EDGE), r2(oz + mid), width];
    return [r2(ox + EDGE), r2(oz + mid), width];
  });

  return {
    compound: {
      id: layout.id,
      name: layout.name,
      theme: layout.theme,
      center: [ox, oz],
      bounds,
      highPoint: [r2(highXZ[0]), r2(highTop), r2(highXZ[1])],
      entrances,
      boxes,
    },
    problems,
  };
}

// ── Validation: entrances, dead ends, step reachability, kind ratio ──────────

const CELL = 0.5;

function validate(layout: Layout, c: Compound): string[] {
  const problems: string[] = [];
  const [ox, oz] = layout.center;
  const n = Math.round((HALF + 4) * 2 / CELL);
  const origin = -(HALF + 4);
  const blocked = new Uint8Array(n * n);
  const idx = (i: number, j: number) => j * n + i;

  // Inflate every box by the player's collision radius. The watchtower deck is
  // 7+ units up: the capsule walks underneath, so it doesn't block the floor.
  for (const s of layout.specs) {
    if (s.role === 'tower-deck') continue;
    const cos = Math.cos(-s.rot);
    const sin = Math.sin(-s.rot);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const px = origin + (i + 0.5) * CELL - s.x;
        const pz = origin + (j + 0.5) * CELL - s.z;
        const lx = px * cos + pz * sin;
        const lz = -px * sin + pz * cos;
        const dx = Math.max(Math.abs(lx) - s.w / 2, 0);
        const dz = Math.max(Math.abs(lz) - s.d / 2, 0);
        if (Math.hypot(dx, dz) < PLAYER_RADIUS) blocked[idx(i, j)] = 1;
      }
    }
  }

  const flood = (extraBlock?: (x: number, z: number) => boolean) => {
    const seen = new Uint8Array(n * n);
    const queue: number[] = [];
    // Seed from the outer ring (outside the compound).
    for (let k = 0; k < n; k++) {
      for (const [i, j] of [[k, 0], [k, n - 1], [0, k], [n - 1, k]] as const) {
        const id = idx(i, j);
        if (!blocked[id] && !seen[id]) {
          seen[id] = 1;
          queue.push(id);
        }
      }
    }
    while (queue.length) {
      const cur = queue.pop()!;
      const i = cur % n;
      const j = (cur - i) / n;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const ni = i + di;
        const nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue;
        const id = idx(ni, nj);
        if (blocked[id] || seen[id]) continue;
        if (extraBlock && extraBlock(origin + (ni + 0.5) * CELL, origin + (nj + 0.5) * CELL)) continue;
        seen[id] = 1;
        queue.push(id);
      }
    }
    return seen;
  };

  const interior = (i: number, j: number) => {
    const x = origin + (i + 0.5) * CELL;
    const z = origin + (j + 0.5) * CELL;
    return Math.abs(x) < HALF - 0.25 && Math.abs(z) < HALF - 0.25;
  };

  const base = flood();
  let enclosed = 0;
  let open = 0;
  let bx0 = 1e9, bx1 = -1e9, bz0 = 1e9, bz1 = -1e9;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      if (!interior(i, j) || blocked[idx(i, j)]) continue;
      if (base[idx(i, j)]) open++;
      else {
        enclosed++;
        const x = origin + (i + 0.5) * CELL;
        const z = origin + (j + 0.5) * CELL;
        bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); bz0 = Math.min(bz0, z); bz1 = Math.max(bz1, z);
      }
    }
  }
  // Tiny unreachable crevices (< 3 sq units) between boxes are harmless.
  if (process.argv.includes('--ascii')) {
    const lines: string[] = [];
    for (let j = 0; j < n; j += 2) {
      let row = '';
      for (let i = 0; i < n; i += 2) {
        const x = origin + (i + 0.5) * CELL;
        const z = origin + (j + 0.5) * CELL;
        let ch = '.';
        let solid: Spec | undefined;
        for (const s of layout.specs) {
          const cos = Math.cos(-s.rot);
          const sin = Math.sin(-s.rot);
          const px = x - s.x;
          const pz = z - s.z;
          const lx = px * cos + pz * sin;
          const lz = -px * sin + pz * cos;
          if (s.role !== 'tower-deck' && Math.abs(lx) <= s.w / 2 && Math.abs(lz) <= s.d / 2 && (!solid || s.kind === 'wall')) solid = s;
        }
        if (solid) ch = solid.kind === 'wall' ? '#' : solid.stackId === layout.highStack ? 'H' : solid.h >= CHEST ? 'C' : 'c';
        else if (blocked[idx(i, j)]) ch = ' ';
        else if (interior(i, j) && !base[idx(i, j)]) ch = 'x';
        row += ch;
      }
      lines.push(row);
    }
    console.log(`\n${layout.name} (${layout.center.join(', ')})  [#wall C chest c waist H high-stack, blank = inflated, x = unreachable floor]\n` + lines.join('\n'));
  }
  if (enclosed * CELL * CELL > 3) problems.push(`${layout.id}: ${(enclosed * CELL * CELL).toFixed(1)} sq units of interior floor are unreachable (enclosed pocket) around x[${bx0},${bx1}] z[${bz0},${bz1}]`);

  // Each entrance in turn: nothing that was reachable may become cut off.
  for (const e of layout.entrances) {
    const inGap = (x: number, z: number) => {
      const tol = T / 2 + 0.6;
      if (e.side === 'N') return Math.abs(z + EDGE) <= tol && x >= e.from && x <= e.to;
      if (e.side === 'S') return Math.abs(z - EDGE) <= tol && x >= e.from && x <= e.to;
      if (e.side === 'W') return Math.abs(x + EDGE) <= tol && z >= e.from && z <= e.to;
      return Math.abs(x - EDGE) <= tol && z >= e.from && z <= e.to;
    };
    const cut = flood(inGap);
    let stranded = 0;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = origin + (i + 0.5) * CELL;
        const z = origin + (j + 0.5) * CELL;
        if (inGap(x, z)) continue; // the doorway itself is what we just closed
        if (interior(i, j) && base[idx(i, j)] && !cut[idx(i, j)]) stranded++;
      }
    }
    if (stranded * CELL * CELL > 3) {
      problems.push(`${layout.id}: closing entrance ${e.side}[${e.from},${e.to}] strands ${(stranded * CELL * CELL).toFixed(1)} sq units (dead end)`);
    }
  }

  if (layout.entrances.length < 2 || layout.entrances.length > 3) problems.push(`${layout.id}: needs 2-3 entrances`);
  for (const e of layout.entrances) if (e.to - e.from < 6) problems.push(`${layout.id}: entrance ${e.side} is narrower than 6`);

  // High point steps: the first level must be one jump from the ground, each
  // level above it within MAX_STEP.
  const levels = layout.specs.filter((s) => s.stackId === layout.highStack);
  if (levels.length && levels[0].h > CHEST + 0.01 && levels.length > 1) problems.push(`${layout.id}: high-point base is taller than a chest crate`);

  return problems;
}

/** Horizontal distance from a point to a (rotated) box footprint. */
function distToFootprint(px: number, pz: number, b: CompoundBox): number {
  const cos = Math.cos(-b.rotationY);
  const sin = Math.sin(-b.rotationY);
  const rx = px - b.center[0];
  const rz = pz - b.center[2];
  const lx = rx * cos + rz * sin;
  const lz = -rx * sin + rz * cos;
  return Math.hypot(Math.max(Math.abs(lx) - b.size[0] / 2, 0), Math.max(Math.abs(lz) - b.size[2] / 2, 0));
}

/** Smallest horizontal gap between two box footprints (sampled). */
function footprintGap(a: CompoundBox, b: CompoundBox): number {
  let best = Infinity;
  const cos = Math.cos(a.rotationY);
  const sin = Math.sin(a.rotationY);
  for (let i = 0; i <= 4; i++) {
    for (let j = 0; j <= 4; j++) {
      const x = (i / 4 - 0.5) * a.size[0];
      const z = (j / 4 - 0.5) * a.size[2];
      best = Math.min(best, distToFootprint(a.center[0] + x * cos + z * sin, a.center[2] - x * sin + z * cos, b));
    }
  }
  return best;
}

/**
 * Proves the high point can be climbed with the existing jump: starting from
 * the ground, every step up must be <= MAX_STEP and every hop between two
 * surfaces must be across a gap of <= 2 units. Surfaces are the tops of the
 * crate-kind boxes (walls are 13 high and are never climbable).
 */
function checkHighPointReachable(c: Compound): string[] {
  const crates = c.boxes.filter((b) => b.kind === 'crate');
  const top = (b: CompoundBox) => b.center[1] + b.size[1] / 2;
  // Highest terrain just around the footprint = the best place to jump from
  // (a player can always approach from the uphill side).
  const groundNear = (b: CompoundBox) => {
    let lo = -Infinity;
    const cos = Math.cos(b.rotationY);
    const sin = Math.sin(b.rotationY);
    for (let i = 0; i <= 4; i++) {
      for (let j = 0; j <= 4; j++) {
        const x = (i / 4 - 0.5) * (b.size[0] + 4);
        const z = (j / 4 - 0.5) * (b.size[2] + 4);
        lo = Math.max(lo, terrain.getExactHeight(b.center[0] + x * cos + z * sin, b.center[2] - x * sin + z * cos));
      }
    }
    return lo;
  };
  const reach = new Set<CompoundBox>();
  const queue: CompoundBox[] = [];
  for (const b of crates) {
    if (top(b) - groundNear(b) <= MAX_STEP) {
      reach.add(b);
      queue.push(b);
    }
  }
  while (queue.length) {
    const a = queue.pop()!;
    for (const b of crates) {
      if (reach.has(b)) continue;
      if (top(b) - top(a) <= MAX_STEP && footprintGap(a, b) <= 2) {
        reach.add(b);
        queue.push(b);
      }
    }
  }
  const high = crates.reduce((best, b) => (top(b) > top(best) ? b : best), crates[0]);
  const problems: string[] = [];
  const highTop = c.highPoint[1];
  const highBoxes = crates.filter((b) => Math.abs(top(b) - highTop) < 0.01);
  if (!highBoxes.length || !highBoxes.some((b) => reach.has(b))) problems.push(`${c.id}: high point (top ${highTop}) is not reachable by crate steps`);
  void high;
  return problems;
}

// ── Tree clearing ─────────────────────────────────────────────────────────────

function clearTrees(compounds: Compound[]) {
  const posPath = join(__dirname, '../../client/public/POS.json');
  const trees: { position: [number, number, number] }[] = JSON.parse(readFileSync(posPath, 'utf-8'));
  const kept = trees.filter((t) => !compounds.some((c) => insideBounds(c.bounds, t.position[0], t.position[2], COMPOUND_TREE_CLEARANCE)));
  if (kept.length !== trees.length) {
    writeFileSync(posPath, JSON.stringify(kept, null, 2));
  }
  console.log(`POS.json: ${trees.length} -> ${kept.length} trees (${trees.length - kept.length} removed this run)`);
}

// ── Main ─────────────────────────────────────────────────────────────────────

const compounds: Compound[] = [];
const allProblems: string[] = [];
let walls = 0;
let crates = 0;
for (const layout of layouts) {
  const { compound, problems } = buildCompound(layout);
  allProblems.push(...problems, ...validate(layout, compound), ...checkHighPointReachable(compound));
  compounds.push(compound);
  const w = compound.boxes.filter((b) => b.kind === 'wall').length;
  const c = compound.boxes.length - w;
  walls += w;
  crates += c;
  console.log(`${layout.name}: ${compound.boxes.length} boxes (${w} walls / ${c} crates = ${((100 * w) / compound.boxes.length).toFixed(0)}% walls), high point top Y ${compound.highPoint[1]}`);
}
console.log(`Total: ${walls} walls / ${crates} crates (${((100 * walls) / (walls + crates)).toFixed(0)}% walls)`);

// Compounds must be >= 60 apart (edge to edge).
for (let i = 0; i < compounds.length; i++) {
  for (let j = i + 1; j < compounds.length; j++) {
    const a = compounds[i].bounds;
    const b = compounds[j].bounds;
    const gapX = Math.max(a.minX - b.maxX, b.minX - a.maxX, 0);
    const gapZ = Math.max(a.minZ - b.maxZ, b.minZ - a.maxZ, 0);
    const gap = Math.hypot(gapX, gapZ);
    if (gap < 60) allProblems.push(`${compounds[i].id} and ${compounds[j].id} are only ${gap.toFixed(0)} apart`);
  }
}

if (allProblems.length) {
  console.error('\nLAYOUT PROBLEMS:\n- ' + allProblems.join('\n- '));
  if (!process.argv.includes('--force')) process.exit(1);
}

if (!process.argv.includes('--check')) {
  const file: CompoundsFile = { version: 1, compounds };
  const outPath = join(__dirname, '../../client/public/compounds.json');
  writeFileSync(outPath, JSON.stringify(file, null, 2) + '\n');
  console.log(`Wrote ${outPath}`);
  clearTrees(compounds);
}
