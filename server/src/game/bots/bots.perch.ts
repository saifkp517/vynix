// Where to climb for a slam: a spot above the target that the bot can walk
// (and jump) to in a straight line, and leap from to come down on it.

import { Vector3 } from 'three';

import { isInsideMap, MAX_WALK_SLOPE } from '../../../../shared/terrain';
import { PLAYER_HEIGHT } from '../players/players.types';
import {
  BOT_HEIGHT_SLAM_DROP,
  BOT_PERCH_CHECKS,
  BOT_PERCH_MAX_WALK,
  BOT_PERCH_MIN_HEIGHT,
  BOT_PERCH_RING_MAX,
  BOT_PERCH_RING_MIN,
  BOT_PERCH_SAMPLES,
  BOT_PERCH_TIMEOUT_MS,
  BOT_TICK_MS,
} from './bots.constants';
import { type Body, isAirborne, type LeapPlan, stepAir, type World } from './bots.air';

/** How close (on the map) counts as being on the perch. */
export const PERCH_REACHED = 2;

// A climb is slow to show on the map: this long without getting closer or higher is stuck.
const STUCK_TICKS = 8;

/**
 * Ticks it takes to get from `from` to `goal` in a straight line, climbing
 * whatever can be jumped up, at `speed` units per second. Null if it gets
 * stuck or takes longer than a climb may.
 */
export function walkRoute(
  from: Vector3,
  goal: Vector3,
  speed: number,
  world: World,
  push: (position: Vector3) => Vector3,
): number | null {
  let body: Body = { position: from.clone(), vy: 0 };
  let closest = Infinity;
  let highest = from.y;
  let stuck = 0;
  const maxTicks = BOT_PERCH_TIMEOUT_MS / BOT_TICK_MS;
  for (let tick = 0; tick <= maxTicks; tick++) {
    const left = Math.hypot(goal.x - body.position.x, goal.z - body.position.z);
    if (left <= PERCH_REACHED && !isAirborne(body.position, world)) return tick;
    if (left < closest - 0.5 || body.position.y > highest + 0.5) stuck = 0;
    else if (++stuck > STUCK_TICKS) return null;
    closest = Math.min(closest, left);
    highest = Math.max(highest, body.position.y);
    body = stepAir(body, world, { goal, speed, jumpAtWalls: true });
    body.position = push(body.position);
  }
  return null;
}

export interface Perch {
  point: Vector3;
  plan: LeapPlan;
  walkTicks: number;
}

/** Footing level enough to stop and aim on. */
function isLevel(x: number, z: number, world: World): boolean {
  const reach = 1.5;
  const here = world.height(x, z);
  return [
    [reach, 0],
    [-reach, 0],
    [0, reach],
    [0, -reach],
  ].every(([dx, dz]) => Math.abs(world.height(x + dx, z + dz) - here) <= reach * MAX_WALK_SLOPE);
}

/**
 * A perch for slamming `target`, or null. Samples a ring around the target,
 * keeps the spots high and near enough, and only tries the walk and the leap
 * for the BOT_PERCH_CHECKS most promising.
 */
export function pickPerch(params: {
  from: Vector3;
  target: Vector3;
  world: World;
  /** Ticks to walk there, or null if it can't be done. */
  route(point: Vector3): number | null;
  /** The leap that would be made from there, or null. */
  leapFrom(point: Vector3): LeapPlan | null;
  random?: () => number;
}): Perch | null {
  const { from, target, world, route, leapFrom, random = Math.random } = params;
  const targetFeet = target.y - PLAYER_HEIGHT;
  const turn = random() * Math.PI * 2;
  const spots: { point: Vector3; promise: number }[] = [];
  for (let i = 0; i < BOT_PERCH_SAMPLES; i++) {
    const angle = turn + (i / BOT_PERCH_SAMPLES) * Math.PI * 2;
    const radius = BOT_PERCH_RING_MIN + random() * (BOT_PERCH_RING_MAX - BOT_PERCH_RING_MIN);
    const x = target.x + Math.cos(angle) * radius;
    const z = target.z + Math.sin(angle) * radius;
    const walk = Math.hypot(x - from.x, z - from.z);
    if (walk > BOT_PERCH_MAX_WALK || !isInsideMap(x, z)) continue;
    const ground = world.height(x, z);
    const gain = ground - targetFeet;
    if (gain < BOT_PERCH_MIN_HEIGHT || !isLevel(x, z, world)) continue;
    spots.push({ point: new Vector3(x, ground + PLAYER_HEIGHT, z), promise: Math.min(gain, 60) - walk * 0.4 });
  }
  spots.sort((a, b) => b.promise - a.promise);

  for (const { point } of spots.slice(0, BOT_PERCH_CHECKS)) {
    // The first that works, most promising first: trying them all costs more than it gains.
    const walkTicks = route(point);
    if (walkTicks === null) continue;
    const plan = leapFrom(point);
    if (plan && plan.drop >= BOT_HEIGHT_SLAM_DROP) return { point, plan, walkTicks };
  }
  return null;
}
