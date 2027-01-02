// The tutorial's last opponent: a neural net that learned to fight by playing
// itself (training/shield). This is its brain and its body; sim.ts gives it the
// world and carries out its hits.
//
// It has to see and move exactly as it did in training (training/terrain/sim.js
// and training/shield/sim.js), or what it learned no longer fits: same inputs in
// the same order and units, 60 steps a second, a decision every 15.
import { PLAYER_HITBOX_Y_OFFSET, knockbackVector } from '../../../shared/combat';
import { EXPLOSION_RADIUS, FIREBALL_COOLDOWN_MS, FIREBALL_SPEED } from '../../../shared/fireball';
import { FIREBALL_MANA_COST, MANA_MAX } from '../../../shared/mana';
import { MAP_HALF_EXTENT, SPAWN_WALL_MARGIN, climbStep, terrainHeight } from '../../../shared/terrain';
import type { Cover } from './cover';
import type { Point } from './layout';
import { RIVAL_KNOBS } from './rivalKnobs';

export const RIVAL_STEP_S = 1 / 60;
const THINK_STEPS = 15;
const INPUTS = 25;
const MIDDLE = 17;
const OUTPUTS = 12;

// Its body. Jump and gravity are the server bots' (bots.constants).
const RUN_SPEED = 22;
const TURN = 10;
const SHIELD_SPEED = 0.5;
const JUMP_SPEED = 25;
const GRAVITY = 39.2;
const GROUNDED_SLACK = 1;
const PUSH_STEPS = 15;
const BODY_RADIUS = 1;
/** A shot leaves from this far above its feet. */
const HAND = 2.5;
const EDGE = MAP_HALF_EXTENT - SPAWN_WALL_MARGIN;

// Its senses.
const FEELER = 8;
const EDGE_WALL = 40;
const SIGHT_CAP = 240;
const REMEMBER_S = 10;
const HEAL_AFTER_S = 10;
const HEAL_PER_S = 10;
const MANA_PER_S = 2;

const H = Math.SQRT1_2;
/** Eight ways to run, clockwise from +z. */
const WAYS: readonly (readonly [number, number])[] = [[0, 1], [H, H], [1, 0], [H, -H], [0, -1], [-H, -H], [-1, 0], [-H, H]];

/** Everything it can know about the world. All heights are of the feet. */
export interface RivalView {
  enemy: { x: number; y: number; z: number; vx: number; vy: number; vz: number; shieldUp: boolean } | null;
  /** The enemy's fireballs in the air. */
  balls: { x: number; y: number; z: number; vx: number; vy: number; vz: number }[];
  /** Whether nothing solid stands between two points. */
  open(a: Point, b: Point): boolean;
  trunks: Cover['trunks'];
}

export interface Decision {
  /** 0 to 7 in WAYS, or null to stand still. */
  way: number | null;
  jump: boolean;
  shoot: boolean;
  shield: boolean;
}

/** The net: inputs -> middle neurons (negatives become 0) -> a score for everything it can do. */
export function think(inputs: readonly number[], knobs: readonly number[] = RIVAL_KNOBS): number[] {
  let k = 0;
  const middle: number[] = [];
  for (let n = 0; n < MIDDLE; n++) {
    let sum = 0;
    for (let i = 0; i < INPUTS; i++) sum += inputs[i] * knobs[k++];
    middle.push(Math.max(0, sum + knobs[k++]));
  }
  const scores: number[] = [];
  for (let o = 0; o < OUTPUTS; o++) {
    let sum = 0;
    for (let n = 0; n < MIDDLE; n++) sum += middle[n] * knobs[k++];
    scores.push(sum + knobs[k++]);
  }
  return scores;
}

const length = (x: number, y: number, z = 0) => Math.sqrt(x * x + y * y + z * z);

export class Rival {
  /** Feet. */
  x: number;
  y: number;
  z: number;
  vx = 0;
  vy = 0;
  vz = 0;
  mana = MANA_MAX;
  shieldUp = false;
  sees = false;
  /** Where it last saw the enemy, and how long ago. */
  seen: { x: number; y: number; z: number; age: number } | null = null;
  /** Which of WAYS it faces: where it last ran. It knows no other compass. */
  face: number;
  /** Time not yet stepped. */
  owed = 0;

  private way: number | null = null;
  private jump = false;
  private shoot = false;
  private wait = 0;
  private pushX = 0;
  private pushZ = 0;
  private steps = 0;

  constructor(x: number, z: number, random: () => number) {
    this.x = x;
    this.z = z;
    this.y = terrainHeight(x, z);
    this.face = Math.floor(random() * 8) % 8;
  }

  private get hand(): Point {
    return { x: this.x, y: this.y + HAND, z: this.z };
  }

  private get middle(): Point {
    return { x: this.x, y: this.y + PLAYER_HITBOX_Y_OFFSET, z: this.z };
  }

  /** Where it looks and points its shield: at the enemy, where it last saw them, or ahead. */
  get aim(): Point {
    if (this.seen) return { x: this.seen.x - this.x, y: this.seen.y - this.y, z: this.seen.z - this.z };
    const [x, z] = WAYS[this.face];
    return { x, y: 0, z };
  }

  /** How long after the last hit it heals, and how fast. */
  static healing(sinceHitS: number, regen: number): number {
    return sinceHitS > HEAL_AFTER_S / regen ? HEAL_PER_S * regen : 0;
  }

  /** A blast shoves it, sideways only, like the server's bots. */
  push(from: Point, scale: number): void {
    const shove = knockbackVector(from, this.middle, EXPLOSION_RADIUS, scale);
    this.pushX += shove.x;
    this.pushZ += shove.z;
  }

  /** One step of 1/60 s. Returns the fireball it casts, if it does. */
  step(view: RivalView): { origin: Point; velocity: Point } | null {
    if (this.steps % THINK_STEPS === 0) {
      this.watch(view);
      const d = this.decide(this.look(view));
      this.way = d.way;
      if (d.way !== null) this.face = d.way;
      this.jump = d.jump;
      this.shieldUp = d.shield;
      this.shoot = d.shoot && !d.shield;
    }
    this.move(view.trunks);
    if (this.pushX || this.pushZ) {
      this.walk(this.pushX * RIVAL_STEP_S, this.pushZ * RIVAL_STEP_S);
      if (this.steps % PUSH_STEPS === 0) {
        this.pushX /= 2;
        this.pushZ /= 2;
        if (length(this.pushX, this.pushZ) < 1) this.pushX = this.pushZ = 0;
      }
    }
    this.steps++;
    this.wait -= RIVAL_STEP_S;
    this.mana = Math.min(MANA_MAX, this.mana + MANA_PER_S * RIVAL_STEP_S);
    return this.shoot && this.wait <= 0 && this.mana >= FIREBALL_MANA_COST && view.enemy ? this.cast(view) : null;
  }

  // ── Seeing ─────────────────────────────────────────────────────────────────

  private canSee(view: RivalView): boolean {
    const e = view.enemy;
    return !!e && view.open(this.hand, { x: e.x, y: e.y + PLAYER_HITBOX_Y_OFFSET, z: e.z });
  }

  private watch(view: RivalView): void {
    const e = view.enemy;
    this.sees = this.canSee(view);
    if (this.sees && e) this.seen = { x: e.x, y: e.y, z: e.z, age: 0 };
    else if (!e) this.seen = null;
    else if (this.seen && (this.seen.age += THINK_STEPS * RIVAL_STEP_S) > REMEMBER_S) this.seen = null;
  }

  /** What the net gets to see, with directions from its own body: right, ahead. */
  look(view: RivalView): number[] {
    const [aheadX, aheadZ] = WAYS[this.face];
    const [rightX, rightZ] = WAYS[(this.face + 2) % 8];
    const right = (x: number, z: number) => x * rightX + z * rightZ;
    const ahead = (x: number, z: number) => x * aheadX + z * aheadZ;
    const body = this.middle;

    // The fireball that gets closest to it first.
    let threat: RivalView['balls'][number] | null = null;
    let soonest = Infinity;
    for (const b of view.balls) {
      const t = ((body.x - b.x) * b.vx + (body.y - b.y) * b.vy + (body.z - b.z) * b.vz) / FIREBALL_SPEED ** 2;
      if (t > 0 && t < soonest && view.open(b, body)) {
        soonest = t;
        threat = b;
      }
    }
    const inputs: number[] = [];
    let miss = Infinity;
    if (threat) {
      const { x, y, z, vx, vy, vz } = threat;
      const dx = x - body.x;
      const dy = y - body.y;
      const dz = z - body.z;
      inputs.push(right(dx, dz) / 10, dy / 10, ahead(dx, dz) / 10, right(vx, vz) / 10, vy / 10, ahead(vx, vz) / 10);
      miss = length(dx + vx * soonest, dy + vy * soonest, dz + vz * soonest);
    } else {
      inputs.push(0, 0, 0, 0, 0, 0);
    }

    inputs.push((this.y - terrainHeight(this.x, this.z)) / 10, this.vy / 10);
    for (let i = 0; i < 8; i++) {
      const [wx, wz] = WAYS[(this.face + i) % 8];
      const x = this.x + wx * FEELER;
      const z = this.z + wz * FEELER;
      inputs.push(length(x, z) > EDGE ? EDGE_WALL / 10 : (terrainHeight(x, z) - this.y) / 10);
    }

    if (this.seen) {
      const dx = this.seen.x - this.x;
      const dz = this.seen.z - this.z;
      const near = Math.min(1, SIGHT_CAP / (length(dx, dz) || 1));
      inputs.push((right(dx, dz) * near) / 30, ((this.seen.y + HAND - this.y) * near) / 30, (ahead(dx, dz) * near) / 30);
    } else {
      inputs.push(0, 0, 0);
    }
    inputs.push(
      this.mana / MANA_MAX,
      this.sees ? 1 : 0,
      this.seen ? this.seen.age / REMEMBER_S : 1,
      this.sees && view.enemy?.shieldUp ? 1 : 0,
      3 * Math.max(0, 1 - soonest),
      3 * Math.max(0, 1 - miss / 12),
    );
    return inputs;
  }

  /** The net's pick, with its run turned back from its own body to the map. */
  decide(inputs: readonly number[]): Decision {
    const scores = think(inputs);
    let best = 0;
    for (let m = 1; m <= 8; m++) if (scores[m] > scores[best]) best = m;
    return {
      way: best === 0 ? null : (best - 1 + this.face) % 8,
      jump: scores[9] > 0,
      shoot: scores[10] > 0,
      shield: scores[11] > 0,
    };
  }

  // ── Moving ─────────────────────────────────────────────────────────────────

  private walk(dx: number, dz: number): void {
    const step = climbStep(Math.max(this.y, terrainHeight(this.x, this.z)), this.x, this.z, dx, dz);
    this.x += step.dx;
    this.z += step.dz;
  }

  private move(trunks: Cover['trunks']): void {
    const [wx, wz] = this.way === null ? [0, 0] : WAYS[this.way];
    const run = RUN_SPEED * (this.shieldUp ? SHIELD_SPEED : 1);
    this.vx += (wx * run - this.vx) * TURN * RIVAL_STEP_S;
    this.vz += (wz * run - this.vz) * TURN * RIVAL_STEP_S;
    this.walk(this.vx * RIVAL_STEP_S, this.vz * RIVAL_STEP_S);
    const out = length(this.x, this.z);
    if (out > EDGE) {
      this.x *= EDGE / out;
      this.z *= EDGE / out;
    }
    // There were no trees in training: here they push it aside.
    for (const t of trunks) {
      const dx = this.x - t.x;
      const dz = this.z - t.z;
      const reach = t.radius + BODY_RADIUS;
      if (Math.abs(dx) > reach || Math.abs(dz) > reach || this.y > t.top) continue;
      const d = length(dx, dz);
      if (d >= reach || d < 1e-6) continue;
      this.x = t.x + (dx / d) * reach;
      this.z = t.z + (dz / d) * reach;
    }
    if (this.jump && this.vy <= 0 && this.y <= terrainHeight(this.x, this.z) + GROUNDED_SLACK) {
      this.vy = JUMP_SPEED;
      this.jump = false;
    }
    this.vy -= GRAVITY * RIVAL_STEP_S;
    this.y += this.vy * RIVAL_STEP_S;
    const floor = terrainHeight(this.x, this.z);
    if (this.y <= floor) {
      this.y = floor;
      if (this.vy < 0) this.vy = 0;
    }
  }

  // ── Shooting. The net says when; the aim is worked out ──────────────────────

  private cast(view: RivalView): { origin: Point; velocity: Point } | null {
    const origin = this.hand;
    let at: Point;
    if (view.enemy && this.canSee(view)) at = this.lead(origin, view.enemy);
    else if (this.seen) at = { x: this.seen.x, y: this.seen.y + PLAYER_HITBOX_Y_OFFSET, z: this.seen.z };
    else return null;
    const dx = at.x - origin.x;
    const dy = at.y - origin.y;
    const dz = at.z - origin.z;
    const s = FIREBALL_SPEED / (length(dx, dy, dz) || 1);
    this.mana -= FIREBALL_MANA_COST;
    this.wait = FIREBALL_COOLDOWN_MS / 1000;
    return { origin, velocity: { x: dx * s, y: dy * s, z: dz * s } };
  }

  /** Where the enemy will be when a fireball gets there, if they keep going. */
  private lead(from: Point, e: NonNullable<RivalView['enemy']>): Point {
    let t = length(e.x - from.x, e.y + PLAYER_HITBOX_Y_OFFSET - from.y, e.z - from.z) / FIREBALL_SPEED;
    let at = from;
    for (let i = 0; i < 12; i++) {
      const x = e.x + e.vx * t;
      const z = e.z + e.vz * t;
      at = { x, y: Math.max(terrainHeight(x, z), e.y + e.vy * t - (GRAVITY * t * t) / 2) + PLAYER_HITBOX_Y_OFFSET, z };
      t = (t + length(at.x - from.x, at.y - from.y, at.z - from.z) / FIREBALL_SPEED) / 2;
    }
    return at;
  }
}
