// How well the bots of an arena fight: from how good the real players in it are.

import { type Player } from '../players/players.types';
import {
  BOT_AIM_ERROR_MAX_RAD,
  BOT_REACTION_DELAY_MAX_MS,
  BOT_REACTION_DELAY_MIN_MS,
  BOT_TICK_MS,
} from './bots.constants';

export interface Difficulty {
  /** Extra time between fireballs, on top of the cooldown everyone has: a bot's own is somewhere in between. */
  fireExtraMinMs: number;
  fireExtraMaxMs: number;
  /** From noticing a target to the first attack, likewise. */
  reactionMinMs: number;
  reactionMaxMs: number;
  /** Largest error of its aim, in radians. */
  aimError: number;
  /** How much of a target's movement it aims ahead for: 0 shoots at where the target is, 1 at where it will be. */
  aimLead: number;
  /** Share of its speed it moves at while fighting or fleeing. */
  fightSpeed: number;
  /** Share of that it circles its target at; 0 stands still. */
  strafe: number;
  /** How often it slams, next to a bot at its best; 0 never. */
  slams: number;
  /** How readily it raises its shield, likewise. */
  shields: number;
  /** Most bots after a king at once, whatever his streak (kingHunters). */
  hunters: number;
}

/** Level 0 to 3. The arena's level is anywhere in between, and so is each of these. */
export const DIFFICULTIES: readonly Difficulty[] = [
  // Rookie
  {
    fireExtraMinMs: 1800,
    fireExtraMaxMs: 2800,
    reactionMinMs: 1200,
    reactionMaxMs: 1800,
    aimError: 0.15,
    aimLead: 0,
    fightSpeed: 0.5,
    strafe: 0,
    slams: 0,
    shields: 0,
    hunters: 1,
  },
  // Normal
  {
    fireExtraMinMs: 600,
    fireExtraMaxMs: 1100,
    reactionMinMs: 600,
    reactionMaxMs: 1000,
    aimError: 0.08,
    aimLead: 0.5,
    fightSpeed: 0.75,
    strafe: 0.5,
    slams: 0.25,
    shields: 0.3,
    hunters: 1,
  },
  // Hard
  {
    fireExtraMinMs: 150,
    fireExtraMaxMs: 500,
    reactionMinMs: 300,
    reactionMaxMs: 700,
    aimError: 0.04,
    aimLead: 1,
    fightSpeed: 1,
    strafe: 1,
    slams: 1,
    shields: 1,
    hunters: 2,
  },
  // Die hard
  {
    fireExtraMinMs: 0,
    fireExtraMaxMs: 150,
    reactionMinMs: BOT_REACTION_DELAY_MIN_MS,
    reactionMaxMs: BOT_REACTION_DELAY_MAX_MS,
    aimError: BOT_AIM_ERROR_MAX_RAD,
    aimLead: 1,
    fightSpeed: 1,
    strafe: 1,
    slams: 1,
    shields: 1,
    hunters: 3,
  },
];
export const MAX_DIFFICULTY = DIFFICULTIES.length - 1;

/** Average kills a life that make a player worth each level. In between, they are in between. */
export const KILLS_FOR_LEVEL: readonly number[] = [0, 2, 5, 10];
/** Over this many of an account's latest lives. */
export const LEVEL_LIVES = 20;
/** With fewer lives than this, the missing ones count as 0 kills, so one lucky life doesn't make a veteran. */
export const LEVEL_LIVES_MIN = 5;

/** From one end of the scale to the other, an arena's level takes this long to follow its players. */
const FULL_SHIFT_MS = 30_000;

export function difficultyAt(level: number): Difficulty {
  const at = Math.min(MAX_DIFFICULTY, Math.max(0, level));
  const low = DIFFICULTIES[Math.floor(at)];
  const high = DIFFICULTIES[Math.ceil(at)];
  const mixed = { ...low };
  for (const key of Object.keys(low) as (keyof Difficulty)[])
    mixed[key] = low[key] + (high[key] - low[key]) * (at % 1);
  mixed.hunters = Math.round(mixed.hunters);
  return mixed;
}

/** The level of a player with these kills in each of their latest lives. */
export function levelForLives(kills: readonly number[]): number {
  const average =
    kills.reduce((sum, k) => sum + k, 0) /
    Math.max(kills.length, LEVEL_LIVES_MIN);
  for (let i = MAX_DIFFICULTY; i > 0; i--) {
    const from = KILLS_FOR_LEVEL[i - 1];
    const to = KILLS_FOR_LEVEL[i];
    if (average >= from)
      return Math.min(i, i - 1 + (average - from) / (to - from));
  }
  return 0;
}

/** The average level of the real players, or null if there are none. Guests are rookies (0), however well they play. */
export function arenaLevel(
  players: readonly Pick<Player, 'isBot' | 'level'>[],
): number | null {
  const real = players.filter((p) => !p.isBot);
  if (!real.length) return null;
  return real.reduce((sum, p) => sum + (p.level ?? 0), 0) / real.length;
}

/** One bot tick of moving from `level` toward `target`, too slowly to notice. */
export function shiftLevel(level: number, target: number): number {
  const most = (MAX_DIFFICULTY * BOT_TICK_MS) / FULL_SHIFT_MS;
  return level + Math.min(most, Math.max(-most, target - level));
}
