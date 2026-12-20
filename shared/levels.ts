// Streak levels, shared by the server (rules) and the client (looks).
// A player climbs from level 1 to 3 by killing without dying; dying drops them
// back to 1. Killing a level-3 player is a bounty: the killer jumps to level 2.
//
// Self-contained (no imports), like shared/fireball.ts.

export type StreakLevel = 1 | 2 | 3;

/** Kills in a row needed to reach level 2 and level 3. */
export const LEVEL_2_STREAK = 2;
export const LEVEL_3_STREAK = 4;

/** Fireball damage multiplier per level (index = level). */
export const LEVEL_DAMAGE = [1, 1, 1.2, 1.4];
/** Health regen speed multiplier per level. */
export const LEVEL_REGEN = [1, 1, 1.5, 2];
/** Blast radius multiplier per level: each level up gets a bigger blast. */
export const LEVEL_BLAST_RADIUS = [1, 1, 1.2, 1.5];

/** Fireball colour per level: yellow, orange, red. */
export const LEVEL_FIREBALL_COLOR = ['#ffd23f', '#ffd23f', '#ff8c1a', '#ff2a1a'];

export function levelForStreak(streak: number): StreakLevel {
  if (streak >= LEVEL_3_STREAK) return 3;
  if (streak >= LEVEL_2_STREAK) return 2;
  return 1;
}
