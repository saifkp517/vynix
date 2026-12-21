// Player roles, picked in the menu, shared by the server (rules) and the client
// (menu, prediction, looks). A role decides what the fire button does; health,
// movement, shield and mana regeneration are the same for everyone.
//
//   wizard   throws fireballs (shared/fireball.ts)
//   stomper  slams the ground: everyone around takes damage, the closest the most
//
// Self-contained (no imports), like shared/levels.ts.

export const ROLES = ['wizard', 'stomper'] as const;
export type Role = (typeof ROLES)[number];
export const DEFAULT_ROLE: Role = 'wizard';

export const isRole = (v: unknown): v is Role => ROLES.includes(v as Role);

/** How far a stomp reaches at level 1. A fireball's blast reaches 9. */
export const STOMP_RADIUS = 24;
/** Reach multiplier per streak level (index = level). */
export const STOMP_LEVEL_RADIUS = [1, 1, 1.15, 1.3];
/** Damage right on top of the stomper, per streak level: at level 3 it kills from full health up close... */
export const STOMP_DAMAGE_CENTER = [77, 77, 100, 150];
/** ...falling in a straight line to this at the very edge. */
export const STOMP_DAMAGE_EDGE = [10, 10, 12, 14];
/** Minimum time between two stomps landing. */
export const STOMP_COOLDOWN_MS = 2000;
export const STOMP_MANA_COST = 15;

/** Damage at `fraction` of the way to the edge (0 = on the stomper, 1 = the edge). */
export function stompDamage(fraction: number, level: 1 | 2 | 3): number {
  const f = Math.min(1, Math.max(0, fraction));
  return STOMP_DAMAGE_CENTER[level] + (STOMP_DAMAGE_EDGE[level] - STOMP_DAMAGE_CENTER[level]) * f;
}
