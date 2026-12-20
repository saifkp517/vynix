// Stun traps, shared by the server (rules) and the client (looks, HUD).
// A player drops a trap on the ground under them (one at a time). Its owner sees
// it clearly; enemies only see a faint glow at its centre. The first
// enemy to step on it is stunned (can't move, cast or shield) and the owner
// gets a loud alert with a marker over the victim. Placing one costs mana
// (shared/mana.ts); traps stay until sprung or pushed out by a newer one.
//
// Self-contained (no imports), like shared/potions.ts.

/** How long a sprung trap stuns its victim. */
export const STUN_DURATION_MS = 2_500;
/** Traps one player can have out at once; placing another removes the oldest. */
export const TRAP_MAX_ACTIVE = 1;
/** A freshly placed trap can't spring until this long after placing. */
export const TRAP_ARM_MS = 1_000;
/** A player's centre within this distance (ground plane) of a trap springs it. */
export const TRAP_TRIGGER_RADIUS = 16;
/** ...while on the ground: feet within this height of the terrain (jumping over or standing on a canopy is safe). */
export const TRAP_TRIGGER_HEIGHT = 3;
/** A stunned player can't be stunned again until this long after their stun ends. */
export const STUN_IMMUNITY_MS = 1_500;

export const TRAP_COLOR = '#c77dff';

/** A trap as its owner sees it. */
export interface TrapInfo {
  id: string;
  x: number;
  y: number;
  z: number;
  /** ms until it is armed, at send time (0 once armed). */
  armsInMs: number;
}
