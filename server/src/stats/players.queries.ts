import type { DatabaseSync } from 'node:sqlite';

/** A visit shorter than this probably never got into the game. */
export const SHORT_VISIT_MS = 60_000;
/** A visit is written to `visits` and to `stat_stays` at almost the same moment. */
const SAME_MOMENT_MS = 2000;

/**
 * SQL conditions that leave out the visits of some accounts, and the arenas
 * nobody else played in. Guests can't be left out: nothing says who they are.
 * The ids go into the SQL itself, so they must be our own integers.
 */
export function hiding(accountIds: number[]) {
  const ids = accountIds.filter(Number.isSafeInteger).join(',');
  const shown = (visit: string) => (ids ? `(${visit}.account_id IS NULL OR ${visit}.account_id NOT IN (${ids}))` : 'TRUE');
  return {
    /** For a row of `visits`. */
    visit: shown,
    /** For a row of `stat_stays`, which doesn't say whose it is: its visit does. */
    stay: (s: string) =>
      ids
        ? `NOT (${s}.is_account = 1 AND EXISTS (
             SELECT 1 FROM visits h WHERE h.arena = ${s}.match_id AND h.account_id IN (${ids})
               AND ABS(h.started_at - ${s}.started_at) < ${SAME_MOMENT_MS} AND ABS(h.ended_at - ${s}.ended_at) < ${SAME_MOMENT_MS}))`
        : 'TRUE',
    /** For a row of `stat_matches`. One from before visits were saved is kept. */
    match: (m: string) =>
      ids
        ? `(NOT EXISTS (SELECT 1 FROM visits h WHERE h.arena = ${m}.match_id)
            OR EXISTS (SELECT 1 FROM visits h WHERE h.arena = ${m}.match_id AND ${shown('h')}))`
        : 'TRUE',
  };
}
export type Hiding = ReturnType<typeof hiding>;

/** How the visits that ended from `from` up to `to` went. Averages are null without visits. */
export function visitFigures(db: DatabaseSync, from: number, to: number, hide: Hiding) {
  const row = db.prepare(
    `SELECT COUNT(*) AS visits,
            COALESCE(SUM(v.ended_at - v.started_at < ${SHORT_VISIT_MS}), 0) AS short,
            COALESCE(SUM(v.kills = 0 AND v.deaths = 0), 0) AS noFight,
            AVG(v.kills) AS avgKills, AVG(v.deaths) AS avgDeaths,
            -- Hidden accounts count as company: whoever met them did meet a person.
            COALESCE(SUM(EXISTS (
              SELECT 1 FROM visits o WHERE o.arena = v.arena AND o.id <> v.id
                AND o.started_at < v.ended_at AND o.ended_at > v.started_at)), 0) AS together
     FROM visits v WHERE v.ended_at >= ? AND v.ended_at < ? AND NOT v.running AND ${hide.visit('v')}`,
  ).get(from, to);
  return { ...row } as {
    visits: number;
    /** Shorter than SHORT_VISIT_MS. */
    short: number;
    /** Neither killed nor died. */
    noFight: number;
    avgKills: number | null;
    avgDeaths: number | null;
    /** Were in the arena at the same time as another real player. */
    together: number;
  };
}
