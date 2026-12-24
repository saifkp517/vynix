// The spawn shield: whoever spawns can't be hurt or pushed until a while after
// they first move themselves. Not the shield players raise (shared/combat.ts).
//
// Self-contained (no imports), like shared/levels.ts.

/** How long it lasts from the player's own first step. Until that step there is no limit. */
export const SPAWN_SHIELD_MS = 3000;
/** Attacking ends it at once. */
export const SPAWN_SHIELD_ENDS_ON_ATTACK = true;
/** Moved this far sideways without saying so: that was a step too (the shielded can't be pushed). */
export const SPAWN_SHIELD_SLACK = 4;

export const SPAWN_SHIELD_COLOR = '#e8f6ff';
