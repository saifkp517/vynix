// Scoring, shared by the server (rules) and the client (popups, feed tags).
// Self-contained (no imports), like shared/levels.ts.

export const POINTS = {
  kill: 100,
  assist: 50,
  kingslayer: 100,
  level3: 150,
  longshot: 50,
} as const;

export type ScoreReason = keyof typeof POINTS;
export type KillBonus = 'kingslayer' | 'level3' | 'longshot';

/** A hit counts toward an assist if the victim dies within this long of it. */
export const ASSIST_WINDOW_MS = 8_000;
/** A direct hit from at least this far (cast point to impact) is a long shot. */
export const LONG_SHOT_DISTANCE = 15;

export const SCORE_LABELS: Record<ScoreReason, string> = {
  kill: 'KILL',
  assist: 'ASSIST',
  kingslayer: 'KINGSLAYER',
  level3: 'LEVEL 3 KILL',
  longshot: 'LONG SHOT',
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
  /** Cast-point-to-impact distance of a direct hit, else null. */
  directShotDistance: number | null;
}): KillBonus[] {
  const out: KillBonus[] = [];
  if (opts.king) out.push('kingslayer');
  if (opts.victimLevel === 3) out.push('level3');
  if (opts.directShotDistance !== null && opts.directShotDistance >= LONG_SHOT_DISTANCE) out.push('longshot');
  return out;
}

export function pointsFor(bonuses: readonly KillBonus[]): number {
  return POINTS.kill + bonuses.reduce((s, b) => s + POINTS[b], 0);
}
