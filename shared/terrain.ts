// Single source of truth for the world's terrain. Imported by the client
// (ground mesh, player footing, shots, spawns) and the server (bot footing,
// shot occlusion, spawns, tree generation) so neither side can drift.
//
// The map is stylised low-poly: flat plateaus stacked TERRACE_STEP units apart,
// joined by short steep rock cliffs, with a few wide RAMPS (where the cliff
// band is stretched out into a walkable slope) so every level can be reached on
// foot, and winding TROUGHS (valley channels with a smooth, walkable floor) that
// cut across the levels. Everything is a pure function of (x, z) and a fixed
// seed, so every match on every machine gets the same map.
//
// Self-contained on purpose (own seeded simplex noise, no imports): the
// client and server resolve npm packages from different node_modules trees, so
// a file in shared/ cannot rely on either of them.

// ── Tunables ──────────────────────────────────────────────────────────────────

/** Vertical distance between neighbouring plateaus. */
export const TERRACE_STEP = 26;
/** Horizontal width of an ordinary cliff band (the steep faces between plateaus). */
export const CLIFF_WIDTH = 4;
/** Horizontal width a cliff band is stretched to where it becomes a ramp. */
export const RAMP_WIDTH = 40;
/** Max slope (degrees) the player / bots may walk up. */
export const MAX_WALK_SLOPE_DEG = 50;
export const MAX_WALK_SLOPE = Math.tan((MAX_WALK_SLOPE_DEG * Math.PI) / 180);
/** Trough floor sits this far below the smooth base field. */
export const TROUGH_DEPTH = 18;
/** Half-width range of a trough floor (full width 15-25). */
export const TROUGH_HALF_WIDTH_MIN = 7.5;
export const TROUGH_HALF_WIDTH_MAX = 12.5;
/** Horizontal width of the bank between a trough floor and the level above it. */
export const TROUGH_BANK = 7;
/** Upper bound of terrainHeight (plateau tops + gentle noise). Lets ray tests early-out. */
export const MAX_TERRAIN_HEIGHT = 90; // includes MOUND_HEIGHT
/** Lower bound of terrainHeight (deepest trough floor). */
export const MIN_TERRAIN_HEIGHT = -100;

/** Distance from the map's centre to the mountain wall on each side. */
export const MAP_HALF_EXTENT = 500;
/** Nobody spawns closer to the mountains than this. */
export const SPAWN_WALL_MARGIN = 15;

/** True if (x, z) is inside the mountains, clear of the wall. */
export function isInsideMap(x: number, z: number, margin = SPAWN_WALL_MARGIN): boolean {
  const limit = MAP_HALF_EXTENT - margin;
  return Math.abs(x) <= limit && Math.abs(z) <= limit;
}

export const TERRAIN_SEED = 12345;

const BASE_AMPLITUDE = 78;
const BASE_FREQ_1 = 0.0019;
const BASE_FREQ_2 = 0.0047;
const TROUGH_FREQ = 0.0030;
/** Rolling mounds on the plateaus: peak height and feature size (world units). */
export const MOUND_HEIGHT = 5;
const MOUND_FREQ = 1 / 38;
const GRAD_EPS = 4;

// ── Seeded 2D simplex noise ───────────────────────────────────────────────────

function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GRAD2 = [
  [1, 1], [-1, 1], [1, -1], [-1, -1],
  [1, 0], [-1, 0], [1, 0], [-1, 0],
  [0, 1], [0, -1], [0, 1], [0, -1],
];
const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;

function buildPermutation(seed: number): { perm: Uint8Array; permMod12: Uint8Array } {
  const rand = mulberry32(seed);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  const perm = new Uint8Array(512);
  const permMod12 = new Uint8Array(512);
  for (let i = 0; i < 512; i++) {
    perm[i] = p[i & 255];
    permMod12[i] = perm[i] % 12;
  }
  return { perm, permMod12 };
}

const { perm: PERM, permMod12: PERM12 } = buildPermutation(TERRAIN_SEED);

/** 2D simplex noise, roughly in [-1, 1]. */
function noise2(xin: number, yin: number): number {
  const s = (xin + yin) * F2;
  const i = Math.floor(xin + s);
  const j = Math.floor(yin + s);
  const t = (i + j) * G2;
  const x0 = xin - (i - t);
  const y0 = yin - (j - t);
  const i1 = x0 > y0 ? 1 : 0;
  const j1 = x0 > y0 ? 0 : 1;
  const x1 = x0 - i1 + G2;
  const y1 = y0 - j1 + G2;
  const x2 = x0 - 1 + 2 * G2;
  const y2 = y0 - 1 + 2 * G2;
  const ii = i & 255;
  const jj = j & 255;

  let n = 0;
  let t0 = 0.5 - x0 * x0 - y0 * y0;
  if (t0 > 0) {
    const g = GRAD2[PERM12[ii + PERM[jj]]];
    t0 *= t0;
    n += t0 * t0 * (g[0] * x0 + g[1] * y0);
  }
  let t1 = 0.5 - x1 * x1 - y1 * y1;
  if (t1 > 0) {
    const g = GRAD2[PERM12[ii + i1 + PERM[jj + j1]]];
    t1 *= t1;
    n += t1 * t1 * (g[0] * x1 + g[1] * y1);
  }
  let t2 = 0.5 - x2 * x2 - y2 * y2;
  if (t2 > 0) {
    const g = GRAD2[PERM12[ii + 1 + PERM[jj + 1]]];
    t2 *= t2;
    n += t2 * t2 * (g[0] * x2 + g[1] * y2);
  }
  return 70 * n;
}

const smoothstep = (a: number, b: number, v: number) => {
  const t = v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a);
  return t * t * (3 - 2 * t);
};
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

// ── The height field ──────────────────────────────────────────────────────────

/** The smooth, un-terraced base field the plateaus are cut from. */
function baseField(x: number, z: number): number {
  return (
    BASE_AMPLITUDE *
    (0.82 * noise2(x * BASE_FREQ_1, z * BASE_FREQ_1) +
      0.18 * noise2(x * BASE_FREQ_2 + 91.7, z * BASE_FREQ_2 - 33.1))
  );
}

/** Everything the height function works out, so callers can also ask what kind of ground this is. */
export interface TerrainSample {
  height: number;
  /** 0..1: how deep inside a trough (valley channel) this point is. */
  trough: number;
  /** 0..1: how far this point's cliff band has been stretched into a ramp. */
  ramp: number;
}

const _sample: TerrainSample = { height: 0, trough: 0, ramp: 0 };

/**
 * Authored ramps: [x, z, radius]. Inside a gate the cliff band is stretched
 * into a ramp and a trough is only a shallow ford. The terrain noise alone
 * leaves a handful of small plateaus ringed by cliffs; `npm run
 * check:terrain -- --repair` finds those and prints the gates that join them to
 * the rest of the map (paste the output here). Edit by hand at your peril:
 * re-run `npm run check:terrain` afterwards.
 */
export const RAMP_GATES: [number, number, number][] = [
  [636, 33, 20],
  [-623, 25, 20],
  [579, -448, 20],
  [280, 666, 20],
  [-12, -328, 20],
  [-708, -493, 20],
  [151, -285, 20],
  [541, -732, 20],
  [462, 684, 20],
  [336, -542, 20],
  [-361, 410, 20],
  [-442, 232, 20],
  [-695, 185, 20],
  [-164, -430, 20],
  [429, 679, 20],
  [-406, 231, 20],
  [-700, 220, 20],
  [379, -511, 20],
  [-180, -303, 20],
  [-176, 490, 20],
  [-222, 499, 20],
  [-194, -339, 20],
  [397, -410, 20],
];
/** Falloff distance past a gate's radius over which its effect fades out. */
const GATE_FADE = 14;

function gateInfluence(x: number, z: number): number {
  let best = 0;
  for (let i = 0; i < RAMP_GATES.length; i++) {
    const [gx, gz, gr] = RAMP_GATES[i];
    const d = Math.hypot(x - gx, z - gz);
    if (d >= gr + GATE_FADE) continue;
    const v = 1 - smoothstep(gr, gr + GATE_FADE, d);
    if (v > best) best = v;
  }
  return best;
}

function sampleInto(x: number, z: number, out: TerrainSample): TerrainSample {
  // Smooth base field and its slope.
  const h0 = baseField(x, z);
  const gx = (baseField(x + GRAD_EPS, z) - h0) / GRAD_EPS;
  const gz = (baseField(x, z + GRAD_EPS) - h0) / GRAD_EPS;
  const g = Math.max(0.02, Math.hypot(gx, gz));

  // Wobble the contour lines a little so cliff edges are not perfect curves.
  const hp = h0 + 2.5 * noise2(x * 0.018 + 11.3, z * 0.018 + 5.1);

  // Ramps: where the low-frequency field is high, or the base field is nearly
  // flat (summits, saddles - which would otherwise leave tiny cliff-locked
  // plateaus), the cliff band is stretched into a long gentle slope.
  const rampNoise = smoothstep(0.14, 0.38, noise2(x * 0.011 + 40.7, z * 0.011 - 12.9));
  const gentle = 1 - smoothstep(0.045, 0.1, g);
  const gate = gateInfluence(x, z);
  const ramp = Math.max(rampNoise, gentle, gate);
  const bandWidth = CLIFF_WIDTH + (RAMP_WIDTH - CLIFF_WIDTH) * ramp;

  // Terrace: snap to multiples of TERRACE_STEP; the climb to the next level
  // happens inside a band of `bandWidth` world units (b is that width as a
  // fraction of one level, given the local slope g).
  const t = hp / TERRACE_STEP;
  const level = Math.floor(t);
  const b = clamp((bandWidth * g) / TERRACE_STEP, 0.003, 0.92);
  const s = smoothstep(1 - b, 1, t - level);
  let terraced = (level + s) * TERRACE_STEP;
  terraced += 0.7 * noise2(x * 0.03 + 7.7, z * 0.03 - 3.3); // gentle plateau texture

  // Mounds: gentle, walkable bumps (at most ~25 degrees) on the plateau tops,
  // faded to nothing at both the foot and the top of every cliff band and on
  // ramps, so cliffs keep their height and ramps stay climbable.
  const u = t - level;
  const onPlateau = smoothstep(0, 0.12, u) * (1 - smoothstep(1 - b - 0.12, 1 - b, u)) * (1 - ramp);
  if (onPlateau > 0) {
    const m = noise2(x * MOUND_FREQ + 301.7, z * MOUND_FREQ - 77.2);
    if (m > 0) terraced += MOUND_HEIGHT * m * m * (3 - 2 * m) * onPlateau;
  }

  // Troughs: |noise| is small along winding curves; divide by its slope for a
  // distance-to-curve estimate in world units, then carve a flat-floored channel.
  const n2 = noise2(x * TROUGH_FREQ + 200.3, z * TROUGH_FREQ + 71.9);
  const n2x = (noise2((x + GRAD_EPS) * TROUGH_FREQ + 200.3, z * TROUGH_FREQ + 71.9) - n2) / GRAD_EPS;
  const n2z = (noise2(x * TROUGH_FREQ + 200.3, (z + GRAD_EPS) * TROUGH_FREQ + 71.9) - n2) / GRAD_EPS;
  const slopeN = Math.max(0.0012, Math.hypot(n2x, n2z));
  const distToCurve = Math.abs(n2) / slopeN;
  const halfWidth =
    TROUGH_HALF_WIDTH_MIN +
    (TROUGH_HALF_WIDTH_MAX - TROUGH_HALF_WIDTH_MIN) * (0.5 + 0.5 * noise2(x * 0.007 + 3.1, z * 0.007 + 88.8));
  const channel = 1 - smoothstep(halfWidth, halfWidth + TROUGH_BANK, distToCurve);
  // Fords: now and then the trough is only a shallow dip, so it can be walked across.
  const ford = smoothstep(0.1, 0.38, noise2(x * 0.009 + 130.2, z * 0.009 - 61.4));
  const fordOrGate = Math.max(ford, gate);
  const depthScale = 1 - 0.9 * fordOrGate;
  const floor = h0 - TROUGH_DEPTH + 0.5 * noise2(x * 0.025 + 5.5, z * 0.025 + 9.9);
  const carve = channel * depthScale;

  out.height = terraced + (floor - terraced) * carve;
  out.trough = channel * (1 - fordOrGate);
  out.ramp = ramp;
  return out;
}

/** World height of the ground at (x, z). */
export function terrainHeight(x: number, z: number): number {
  return sampleInto(x, z, _sample).height;
}

/** Height plus what kind of ground it is (trough depth, ramp-ness). Returns a fresh object. */
export function terrainSample(x: number, z: number): TerrainSample {
  return sampleInto(x, z, { height: 0, trough: 0, ramp: 0 });
}

// ── Slope helpers ─────────────────────────────────────────────────────────────

/** Central-difference gradient (rise per unit run) of the ground at (x, z). */
export function terrainGradient(x: number, z: number, out: { x: number; z: number } = { x: 0, z: 0 }, eps = 1): { x: number; z: number } {
  out.x = (terrainHeight(x + eps, z) - terrainHeight(x - eps, z)) / (2 * eps);
  out.z = (terrainHeight(x, z + eps) - terrainHeight(x, z - eps)) / (2 * eps);
  return out;
}

/** Steepest rise per unit run (tan of the slope angle) at (x, z). */
export function terrainSlope(x: number, z: number): number {
  const g = terrainGradient(x, z);
  return Math.hypot(g.x, g.z);
}

/**
 * True if the ground within `radius` of (x, z) is gentle everywhere (checked
 * at the centre and 8 points around it). Used for spawns and tree placement:
 * "on a plateau or a trough floor, never on a cliff face".
 */
export function isGentleGround(x: number, z: number, radius = 3, maxSlope = Math.tan((25 * Math.PI) / 180)): boolean {
  if (terrainSlope(x, z) > maxSlope) return false;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    if (terrainSlope(x + Math.cos(a) * radius, z + Math.sin(a) * radius) > maxSlope) return false;
  }
  return true;
}

const _grad = { x: 0, z: 0 };
const _stepOut = { dx: 0, dz: 0, blocked: false, nx: 0, nz: 0 };

export interface ClimbStepResult {
  /** Horizontal move that may actually be applied. */
  dx: number;
  dz: number;
  /** True if the requested move was (partly) refused by a cliff. */
  blocked: boolean;
  /** Horizontal unit vector pointing uphill into the cliff (only meaningful when blocked). */
  nx: number;
  nz: number;
}

/**
 * The climb limit. A body whose feet are at `feetY` and that wants to move by
 * (dx, dz) from (x, z) may do so only if the ground at the destination is no
 * more than MAX_WALK_SLOPE x the distance moved above its feet. A step down is
 * always fine (you fall off cliffs); a jump that has not cleared the ledge is
 * refused, so a 14-unit cliff cannot be jumped (jump apex is ~8 on the ground,
 * ~11.5 off a canopy). If the straight move is refused, the move is slid along
 * the cliff face (the uphill component removed); if that is refused too the
 * body does not move. The returned object is reused - read it immediately.
 */
export function climbStep(feetY: number, x: number, z: number, dx: number, dz: number): ClimbStepResult {
  const out = _stepOut;
  out.dx = dx;
  out.dz = dz;
  out.blocked = false;
  out.nx = 0;
  out.nz = 0;
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-6) return out;

  const allowed = (mx: number, mz: number) => {
    const d = Math.hypot(mx, mz);
    return terrainHeight(x + mx, z + mz) - feetY <= MAX_WALK_SLOPE * d + 0.05;
  };
  if (allowed(dx, dz)) return out;

  // Uphill direction at the destination: the cliff's horizontal normal.
  terrainGradient(x + dx, z + dz, _grad, 0.75);
  let glen = Math.hypot(_grad.x, _grad.z);
  let ux: number;
  let uz: number;
  if (glen > 1e-4) {
    ux = _grad.x / glen;
    uz = _grad.z / glen;
  } else {
    ux = dx / dist;
    uz = dz / dist;
    glen = 0;
  }
  out.blocked = true;
  out.nx = ux;
  out.nz = uz;

  const into = dx * ux + dz * uz;
  const sx = dx - ux * Math.max(0, into);
  const sz = dz - uz * Math.max(0, into);
  if (Math.hypot(sx, sz) > 1e-4 && allowed(sx, sz)) {
    out.dx = sx;
    out.dz = sz;
  } else {
    out.dx = 0;
    out.dz = 0;
  }
  return out;
}

// ── Rays ──────────────────────────────────────────────────────────────────────

/** Spacing of the samples a ray is marched at before the crossing is refined. */
export const TERRAIN_RAY_STEP = 1.5;

/**
 * Distance along a ray (unit direction) to where it first dips below the
 * ground, or Infinity if it does not within `maxDist`. Marches the ray every
 * TERRAIN_RAY_STEP units, then bisects the crossing (`height` defaults to the
 * real terrain; tests pass a stub). The origin itself is
 * ignored (a shooter standing on a ledge is above ground by definition).
 */
export function terrainRayDistance(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  maxDist: number,
  step = TERRAIN_RAY_STEP,
  height: (x: number, z: number) => number = terrainHeight,
): number {
  const endY = oy + dy * maxDist;
  // The ray is straight, so its lowest point is at an end: if both ends are
  // above the highest ground that exists, nothing can be in the way.
  if (Math.min(oy, endY) > MAX_TERRAIN_HEIGHT) return Infinity;

  let prevT = 0;
  for (let t = step; t < maxDist; t += step) {
    const y = oy + dy * t;
    if (dy >= 0 && y > MAX_TERRAIN_HEIGHT) return Infinity; // climbing away, nothing can be above this
    if (y < height(ox + dx * t, oz + dz * t)) {
      let lo = prevT;
      let hi = t;
      for (let i = 0; i < 10; i++) {
        const mid = (lo + hi) / 2;
        if (oy + dy * mid < height(ox + dx * mid, oz + dz * mid)) hi = mid;
        else lo = mid;
      }
      return hi;
    }
    prevT = t;
  }
  return Infinity;
}
