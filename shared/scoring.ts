// Scoring, shared by the server (rules) and the client (popups, feed tags).
// Imports only other shared files.

import { distancePower } from './distancePower';

export const POINTS = {
  kill: 100,
  assist: 50,
  kingslayer: 100,
  level3: 150,
  // How the kill was made. A wizard earns it for striking the victim with the fireball itself,
  // not the blast; a stomper earns more for dropping farther (STOMP_STYLES).
  directHit: 100,
  groundPounder: 25,
  skyDrop: 50,
  meteor: 75,
  earthshatter: 100,
} as const;

export type ScoreReason = keyof typeof POINTS;

/**
 * One per level of the distance multiplier (distancePower: x1, x2, x3, x4, so from 0, 30, 60
 * and 90 units): how far a stomper's slam dropped.
 */
export const STOMP_STYLES = ['groundPounder', 'skyDrop', 'meteor', 'earthshatter'] as const satisfies readonly ScoreReason[];
export type KillStyle = 'directHit' | (typeof STOMP_STYLES)[number];
export type KillBonus = 'kingslayer' | 'level3' | KillStyle;

/** 1 to 4 for a kill style (a direct hit is a 4), 0 for any other reason. */
export function styleTier(reason: ScoreReason): number {
  if (reason === 'directHit') return 4;
  return (STOMP_STYLES as readonly ScoreReason[]).indexOf(reason) + 1;
}

/** The style of a kill by a slam that dropped `distance` units. */
export function stompStyle(distance: number): KillStyle {
  return STOMP_STYLES[Math.floor(distancePower(distance)) - 1];
}

/** A hit counts toward an assist if the victim dies within this long of it. */
export const ASSIST_WINDOW_MS = 8_000;

export const SCORE_LABELS: Record<ScoreReason, string> = {
  kill: 'KILL',
  assist: 'ASSIST',
  kingslayer: 'KINGSLAYER',
  level3: 'LEVEL 3 KILL',
  directHit: 'DIRECT HIT!!',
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
  /** How it was made; null for a wizard's splash or poison. */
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
