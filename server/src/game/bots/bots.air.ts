// A bot off the walking path: jumping, climbing a cliff, or leaping into a
// slam. The same physics as a player's client (TPP.tsx), in plain functions,
// so what a bot plans is exactly what it then does.

import { Vector3 } from 'three';

import { distancePower } from '../../../../shared/distancePower';
import { STOMP_RADIUS, stompDamage } from '../../../../shared/stomp';
import { isInsideMap, MAX_WALK_SLOPE } from '../../../../shared/terrain';
import { PLAYER_HEIGHT } from '../players/players.types';
import { BOT_GRAVITY, BOT_JUMP_SPEED, BOT_SLAM_FALL_SPEED, BOT_TICK_MS } from './bots.constants';

export interface World {
  height(x: number, z: number): number;
}

/** True if nothing solid (ground, trunk, canopy) is in the straight line between two points. */
export type ClearPath = (from: Vector3, to: Vector3) => boolean;

/** Eye-level position (like Player.position) and vertical speed. */
export interface Body {
  position: Vector3;
  vy: number;
}

const SUBSTEP_MS = 50;
// A client checks the climb limit every frame, so it gets up a face in shorter
// moves than a whole step here. A refused move is retried at these fractions.
const CLIMB_FRACTIONS = [1, 1 / 3];
// A client counts this little above the ground as standing (it may jump).
const GROUNDED_SLACK = 1;

/** True while the body is too high above the ground to be walking on it. */
export function isAirborne(position: Vector3, world: World): boolean {
  return position.y - world.height(position.x, position.z) - PLAYER_HEIGHT > GROUNDED_SLACK;
}

export interface AirInput {
  /** Steers toward this point (x, z), never past it. */
  goal: { x: number; z: number };
  /** Horizontal units per second. */
  speed: number;
  /** Jump whenever the ground ahead is too steep to walk up: how a player climbs a cliff. */
  jumpAtWalls?: boolean;
  /** Fall at this steady speed instead of under gravity (a slam's way down). */
  fallSpeed?: number;
  /** Extra horizontal speed: what is left of a knockback. */
  drift?: { x: number; z: number };
}

/** The body one bot tick later. Never below the ground, never up a face steeper than a player's climb limit. */
export function stepAir(body: Body, world: World, input: AirInput): Body {
  const position = body.position.clone();
  let vy = body.vy;
  const steps = Math.ceil(BOT_TICK_MS / SUBSTEP_MS);
  const dt = BOT_TICK_MS / steps / 1000;

  for (let i = 0; i < steps; i++) {
    const ground = world.height(position.x, position.z);
    // A start a little under standing height must not swallow the jump.
    position.y = Math.max(position.y, ground + PLAYER_HEIGHT);
    const grounded = position.y <= ground + PLAYER_HEIGHT + GROUNDED_SLACK && vy <= 0;
    const toX = input.goal.x - position.x;
    const toZ = input.goal.z - position.z;
    const left = Math.hypot(toX, toZ);
    const walk = left > 1e-6 ? Math.min(left, input.speed * dt) / left : 0;
    const dx = toX * walk + (input.drift?.x ?? 0) * dt;
    const dz = toZ * walk + (input.drift?.z ?? 0) * dt;
    const length = Math.hypot(dx, dz);
    if (length > 1e-6) {
      // The climb limit of shared/terrain's climbStep, from where the feet are now.
      const feet = Math.max(position.y - PLAYER_HEIGHT, ground);
      const part = CLIMB_FRACTIONS.find(
        (f) => world.height(position.x + dx * f, position.z + dz * f) - feet <= MAX_WALK_SLOPE * length * f + 0.05,
      );
      if (part) {
        position.x += dx * part;
        position.z += dz * part;
      }
      if (part !== 1 && input.jumpAtWalls && grounded) vy = BOT_JUMP_SPEED;
    }

    vy = input.fallSpeed ? -input.fallSpeed : vy - BOT_GRAVITY * dt;
    position.y += vy * dt;
    const floor = world.height(position.x, position.z) + PLAYER_HEIGHT;
    if (position.y <= floor) {
      position.y = floor;
      vy = 0;
    }
  }
  return { position, vy };
}

// ── The leap ─────────────────────────────────────────────────────────────────

export interface Leap extends Body {
  aim: { x: number; z: number };
  speed: number;
  /** The tick the slam is pressed on, and how many it then hangs. */
  pressTick: number;
  hangTicks: number;
  /** Ticks flown so far. */
  tick: number;
  /** 'aborted': back on the ground before the slam could be pressed. */
  phase: 'rise' | 'hang' | 'fall' | 'landed' | 'aborted';
}

export function takeOff(from: Vector3, aim: { x: number; z: number }, speed: number, pressTick: number, hangTicks: number): Leap {
  return { position: from.clone(), vy: BOT_JUMP_SPEED, aim, speed, pressTick, hangTicks, tick: 0, phase: 'rise' };
}

/**
 * The leap one tick later: a jump toward the aim, the slam pressed after
 * pressTick ticks, a hang on the spot, then down, still steering at the aim.
 */
export function advanceLeap(leap: Leap, world: World, drift?: { x: number; z: number }): Leap {
  if (leap.phase === 'landed' || leap.phase === 'aborted') return leap;
  const tick = leap.tick + 1;
  const goal = leap.aim;

  if (tick <= leap.pressTick) {
    const body = stepAir(leap, world, { goal, speed: leap.speed, drift });
    if (body.position.y - world.height(body.position.x, body.position.z) - PLAYER_HEIGHT < 0.05) {
      return { ...leap, ...body, tick, phase: 'aborted' };
    }
    return { ...leap, ...body, tick, phase: tick === leap.pressTick ? 'hang' : 'rise' };
  }

  if (tick <= leap.pressTick + leap.hangTicks) {
    // Held still in the air; only a knockback moves it.
    const position = stepAir({ position: leap.position, vy: 0 }, world, { goal: leap.position, speed: 0, drift }).position;
    position.y = Math.max(leap.position.y, position.y);
    return { ...leap, position, vy: 0, tick, phase: 'hang' };
  }

  const body = stepAir(leap, world, { goal, speed: leap.speed, fallSpeed: BOT_SLAM_FALL_SPEED, drift });
  const landed = body.position.y - world.height(body.position.x, body.position.z) - PLAYER_HEIGHT < 0.05;
  return { ...leap, ...body, tick, phase: landed ? 'landed' : 'fall' };
}

// More than any leap takes: the highest drop on the map falls in under 3 s.
const MAX_LEAP_TICKS = 24;

/** A flight so far: where it is and every tick's position. */
interface Flown {
  end: Leap;
  path: Vector3[];
  pressY: number;
}

/** The leap flown on until `done`, landing or giving up. */
function flyOn(from: Flown, world: World, done: (leap: Leap) => boolean = () => false): Flown {
  let { end, pressY } = from;
  const path = [...from.path];
  while (end.phase !== 'landed' && end.phase !== 'aborted' && end.tick < MAX_LEAP_TICKS && !done(end)) {
    end = advanceLeap(end, world);
    path.push(end.position);
    if (end.tick === end.pressTick) pressY = end.position.y;
  }
  return { end, path, pressY };
}

/** The leap flown to its end: every tick's position, and whether it can be flown. */
export function flyOut(leap: Leap, world: World): Flown {
  return flyOn({ end: leap, path: [leap.position], pressY: leap.position.y }, world);
}

export function isPathClear(path: Vector3[], clear: ClearPath): boolean {
  return path.every((to, i) => i === 0 || path[i - 1].distanceToSquared(to) < 0.01 || clear(path[i - 1], to));
}

/** What a level 1 slam landing at `landing` after `drop` would do to someone standing at `target`. */
export function slamDamage(landing: Vector3, target: Vector3, drop: number): number {
  const distance = landing.distanceTo(target);
  return distance > STOMP_RADIUS ? 0 : stompDamage(distance / STOMP_RADIUS, 1) * distancePower(drop);
}

export interface LeapPlan {
  leap: Leap;
  landing: Vector3;
  drop: number;
  damage: number;
}

// When to press, in ticks after takeoff: early is quick, late carries farther.
const PRESS_TICKS = [1, 2, 3, 5];
// Damage a tick of extra flight is worth giving up to be quicker about it.
const TICK_COST = 4;

/**
 * The best leap from `from` toward `aim`, judged by what it would do to
 * `target`: null if none can be flown (walls, leaves, the ground coming up
 * too soon, the mountains) or none would reach.
 */
export function planLeap(params: {
  from: Vector3;
  aim: { x: number; z: number };
  target: Vector3;
  speed: number;
  hangTicks: number;
  world: World;
  clear: ClearPath;
}): LeapPlan | null {
  const { from, aim, target, speed, hangTicks, world, clear } = params;
  const plans: (LeapPlan & { path: Vector3[]; score: number })[] = [];
  // Every press time shares the rise up to it: fly that once, branching off.
  const leap = takeOff(from, aim, speed, PRESS_TICKS[PRESS_TICKS.length - 1], hangTicks);
  let rise: Flown = { end: leap, path: [from], pressY: from.y };
  for (const pressTick of PRESS_TICKS) {
    rise = flyOn(rise, world, (l) => l.tick >= pressTick - 1);
    const { end, path, pressY } = flyOn({ ...rise, end: { ...rise.end, pressTick } }, world);
    if (end.phase !== 'landed' || !isInsideMap(end.position.x, end.position.z)) continue;
    const drop = pressY - end.position.y;
    const damage = slamDamage(end.position, target, drop);
    if (damage <= 0) continue;
    plans.push({ leap: { ...leap, pressTick }, landing: end.position, drop, damage, path, score: damage - pressTick * TICK_COST });
  }
  plans.sort((a, b) => b.score - a.score);
  // The line-of-flight test is the dear part: only as far down the list as needed.
  const best = plans.find((plan) => isPathClear(plan.path, clear));
  return best ? { leap: best.leap, landing: best.landing, drop: best.drop, damage: best.damage } : null;
}
