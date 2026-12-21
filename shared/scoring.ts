// Scoring, shared by the server (rules) and the client (popups, feed tags).
// Imports only other shared files.

import { distancePower } from './distancePower';
import type { Role } from './roles';

export const POINTS = {
  kill: 100,
  assist: 50,
  kingslayer: 100,
  level3: 150,
  // How the kill was made, by distance covered: see KILL_STYLES. A wizard earns more for
  // getting close, a stomper for dropping farther.
  closeCombatant: 100,
  marksman: 75,
  sharpshooter: 50,
  sniper: 25,
  groundPounder: 25,
  skyDrop: 50,
  meteor: 75,
  earthshatter: 100,
} as const;

export type ScoreReason = keyof typeof POINTS;

/**
 * One per level of the distance multiplier (distancePower: x1, x2, x3, x4, so from 0, 30, 60
 * and 90 units): how far a wizard's fireball flew, or how far a stomper's slam dropped.
 */
export const KILL_STYLES = {
  wizard: ['closeCombatant', 'marksman', 'sharpshooter', 'sniper'],
  stomper: ['groundPounder', 'skyDrop', 'meteor', 'earthshatter'],
} as const satisfies Record<Role, readonly ScoreReason[]>;
export type KillStyle = (typeof KILL_STYLES)[Role][number];
export type KillBonus = 'kingslayer' | 'level3' | KillStyle;

/** 1 to 4 for a kill style, 0 for any other reason. */
export function styleTier(reason: ScoreReason): number {
  for (const styles of Object.values(KILL_STYLES)) {
    const i = (styles as readonly ScoreReason[]).indexOf(reason);
    if (i >= 0) return i + 1;
  }
  return 0;
}

/** The style of a kill by an attack that covered `distance` units. */
export function killStyle(role: Role, distance: number): KillStyle {
  return KILL_STYLES[role][Math.floor(distancePower(distance)) - 1];
}

/** A hit counts toward an assist if the victim dies within this long of it. */
export const ASSIST_WINDOW_MS = 8_000;

export const SCORE_LABELS: Record<ScoreReason, string> = {
  kill: 'KILL',
  assist: 'ASSIST',
  kingslayer: 'KINGSLAYER',
  level3: 'LEVEL 3 KILL',
  closeCombatant: 'CLOSE COMBATANT!!',
  marksman: 'MARKSMAN!!',
  sharpshooter: 'SHARPSHOOTER!!',
  sniper: 'SNIPER!!',
  groundPounder: 'GROUND POUNDER!!',
  skyDrop: 'SKY DROP!!',
  meteor: 'METEOR!!',
  earthshatter: 'EARTHSHATTER!!',
};

/** Who (besides the killer) hit the victim recently enough to get an assist. */
export function assistersFor(
  hits: ReadonlyMap<string, number>,
  killerId: string,
  victimId: string,
  now: number,
): string[] {
  const out: string[] = [];
  for (const [id, at] of hits) {
    if (id === killerId || id === victimId) continue;
    if (now - at <= ASSIST_WINDOW_MS) out.push(id);
  }
  return out;
}

/**
 * The room's king, who wears the crown: top of the scoreboard with at least one
 * kill. A tie keeps the current king.
 */
export function pickKing(
  players: ReadonlyArray<{ id: string; score: number; kills: number }>,
  currentId: string | null,
): string | null {
  let best: { id: string; score: number } | null = null;
  for (const p of players) {
    if (p.kills < 1) continue;
    if (!best || p.score > best.score || (p.score === best.score && p.id === currentId)) best = p;
  }
  return best?.id ?? null;
}

/** Bonuses earned by a kill. */
export function killBonuses(opts: {
  king: boolean;
  victimLevel: number;
  /** How it was made; null for a volatile flask's blast. */
  style: KillStyle | null;
}): KillBonus[] {
  const out: KillBonus[] = [];
  if (opts.king) out.push('kingslayer');
  if (opts.victimLevel === 3) out.push('level3');
  if (opts.style) out.push(opts.style);
  return out;
}

export function pointsFor(bonuses: readonly KillBonus[]): number {
  return POINTS.kill + bonuses.reduce((s, b) => s + POINTS[b], 0);
}
