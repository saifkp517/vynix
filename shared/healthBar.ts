// How a health number is drawn: a bar for the current hundred, and one pip for
// every full hundred above the first. Health boxes take anyone past 100 (see
// shared/potions.ts), and our own HUD and replays draw it this way. Over other players in a match
// there is no bar: the orbs circling them count their hundreds (livesOf).
//
//   60 -> 60%, 0 pips     150 -> 50%, 1 pip     200 -> full, 1 pip     600 -> full, 5 pips
//
// Self-contained (no imports), like shared/roles.ts.

/** Above this many pips a row is too wide: show one pip and "x7" instead. */
export const MAX_PIP_ROW = 5;

export interface HealthBar {
  /** How full the bar is, 0 to 1. */
  fill: number;
  /** Pips for the extra hundreds. */
  pips: number;
}

export function healthBar(health: number): HealthBar {
  if (!(health > 0)) return { fill: 0, pips: 0 };
  if (health <= 100) return { fill: health / 100, pips: 0 };
  const pips = Math.ceil(health / 100) - 1;
  return { fill: (health - pips * 100) / 100, pips };
}

/** Lives stacked, counting the one in use: 100 -> 1, 130 -> 2, 1000 -> 10, 0 when dead. */
export const livesOf = (health: number): number => (health > 0 ? healthBar(health).pips + 1 : 0);
