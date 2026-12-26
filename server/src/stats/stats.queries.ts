import type { DatabaseSync } from 'node:sqlite';

import { hiding, visitFigures } from './players.queries';

const HOUR = 60 * 60_000;

/** Period length and the width of one trend bar. */
export const PERIODS = {
  '24h': { spanMs: 24 * HOUR, bucketMs: HOUR },
  '7d': { spanMs: 7 * 24 * HOUR, bucketMs: 24 * HOUR },
  '30d': { spanMs: 30 * 24 * HOUR, bucketMs: 24 * HOUR },
} as const;
export type Period = keyof typeof PERIODS;

export const isPeriod = (value: unknown): value is Period =>
  typeof value === 'string' && Object.hasOwn(PERIODS, value);

const RECENT_LIMIT = 50;

export interface RecentRow {
  matchId: string;
  endedAt: number;
  kind: string;
  durationMs: number;
  stays: number;
  /** Null if the bandwidth could not be measured. */
  sent: number | null;
  received: number | null;
}

type Row = Record<string, number | null>;
const num = (value: unknown): number | null => (typeof value === 'number' ? value : null);

/**
 * Everything the stats page shows for the last `period` and the one before it, aggregated in SQL.
 * Arenas ("matches"), stays and lives each belong to the period they ended in. Arenas still
 * open (`running`) have a row already, but no length yet: they are left out. Times are
 * milliseconds, bytes are bytes; null means nothing to average. The visits of the
 * accounts in `hidden` are left out, and arenas only they played in.
 */
export function summarize(
  db: DatabaseSync,
  period: Period,
  now: number,
  running: string[],
  lifeLengths: (from: number, to: number) => { lives: number; avgLifeMs: number | null; medianLifeMs: number | null },
  hidden: number[] = [],
) {
  const { spanMs, bucketMs } = PERIODS[period];
  const since = now - spanMs;
  const range = (from: number, to: number) => [from, to] as const;
  const current = range(since, now + 1);
  const previous = range(since - spanMs, since);

  const open = JSON.stringify(running);
  const hide = hiding(hidden);
  const closed = (m: string) => `${m}.match_id NOT IN (SELECT value FROM json_each(?)) AND ${hide.match(m)}`;

  const matchesIn = ([from, to]: readonly [number, number]) =>
    db.prepare(
      `SELECT COUNT(*) AS matches, AVG(duration_ms) AS avgMatchMs, AVG(bytes_sent) AS avgSent,
              AVG(bytes_received) AS avgReceived, AVG(bytes_sent + bytes_received) AS avgTotal,
              COUNT(bytes_sent) AS measured
       FROM stat_matches WHERE ended_at >= ? AND ended_at < ? AND ${closed('stat_matches')}`,
    ).get(from, to, open) as Row;

  const staysIn = ([from, to]: readonly [number, number]) =>
    db.prepare(
      `SELECT COUNT(*) AS stays, AVG(s.duration_ms) AS avgStayMs
       FROM stat_stays s WHERE s.ended_at >= ? AND s.ended_at < ? AND ${hide.stay('s')}`,
    ).get(from, to) as Row;

  const median = (expr: string, table: string, where: string, params: (string | number)[]) =>
    num(
      (db.prepare(
        `WITH v AS (SELECT ${expr} AS x FROM ${table} WHERE ended_at >= ? AND ended_at < ? AND ${where} AND ${expr} IS NOT NULL)
         SELECT AVG(x) AS median FROM (
           SELECT x FROM v ORDER BY x
           LIMIT 2 - (SELECT COUNT(*) FROM v) % 2 OFFSET (SELECT (COUNT(*) - 1) / 2 FROM v))`,
      ).get(...params) as Row).median,
    );

  const totals = (r: Row, s: Row, l: ReturnType<typeof lifeLengths>) => ({
    matches: r.matches ?? 0,
    stays: s.stays ?? 0,
    avgStayMs: num(s.avgStayMs),
    lives: l.lives,
    avgLifeMs: l.avgLifeMs,
    avgMatchMs: num(r.avgMatchMs),
    avgSentBytes: num(r.avgSent),
    avgReceivedBytes: num(r.avgReceived),
    avgTotalBytes: num(r.avgTotal),
    /** Matches whose bandwidth could be measured. */
    measuredMatches: r.measured ?? 0,
  });

  const lifeTimes = lifeLengths(...current);
  const latest = totals(matchesIn(current), staysIn(current), lifeTimes);
  const before = totals(matchesIn(previous), staysIn(previous), lifeLengths(...previous));

  const byAccount = db.prepare(
    `SELECT s.is_account AS isAccount, COUNT(*) AS stays, AVG(s.duration_ms) AS avgStayMs
     FROM stat_stays s WHERE s.ended_at >= ? AND s.ended_at < ? AND ${hide.stay('s')} GROUP BY s.is_account`,
  ).all(...current) as Row[];
  const accountSplit = (isAccount: number) => {
    const row = byAccount.find((r) => r.isAccount === isAccount);
    return { stays: row?.stays ?? 0, avgStayMs: num(row?.avgStayMs) };
  };

  const byKind = db.prepare(
    `SELECT kind, COUNT(*) AS matches, AVG(duration_ms) AS avgMatchMs, AVG(bytes_sent + bytes_received) AS avgTotal
     FROM stat_matches WHERE ended_at >= ? AND ended_at < ? AND ${closed('stat_matches')} GROUP BY kind`,
  ).all(...current, open) as unknown as (Row & { kind: string })[];
  const kindSplit = (kind: string) => {
    const row = byKind.find((r) => r.kind === kind);
    return { matches: row?.matches ?? 0, avgMatchMs: num(row?.avgMatchMs), avgTotalBytes: num(row?.avgTotal) };
  };

  // One entry per bar, oldest first; empty bars are kept so the chart keeps its shape.
  const buckets = Math.round(spanMs / bucketMs);
  const bucketRows = db.prepare(
    `SELECT CAST((m.ended_at - ?) / ? AS INTEGER) AS b, COUNT(DISTINCT m.match_id) AS matches,
            AVG(m.duration_ms) AS avgMatchMs, AVG(m.bytes_sent + m.bytes_received) AS avgTotal
     FROM stat_matches m WHERE m.ended_at >= ? AND m.ended_at < ? AND ${closed('m')} GROUP BY b`,
  ).all(since, bucketMs, ...current, open) as Row[];
  const stayBucketRows = db.prepare(
    `SELECT CAST((s.ended_at - ?) / ? AS INTEGER) AS b, AVG(s.duration_ms) AS avgStayMs
     FROM stat_stays s WHERE s.ended_at >= ? AND s.ended_at < ? AND ${hide.stay('s')} GROUP BY b`,
  ).all(since, bucketMs, ...current) as Row[];
  const trend = Array.from({ length: buckets }, (_, i) => {
    const r = bucketRows.find((x) => x.b === i);
    const s = stayBucketRows.find((x) => x.b === i);
    return {
      start: since + i * bucketMs,
      matches: r?.matches ?? 0,
      avgStayMs: num(s?.avgStayMs),
      avgMatchMs: num(r?.avgMatchMs),
      avgTotalBytes: num(r?.avgTotal),
    };
  });

  const recent = (db.prepare(
    `SELECT match_id AS matchId, ended_at AS endedAt, kind, duration_ms AS durationMs,
            ${hidden.length ? `(SELECT COUNT(*) FROM stat_stays s WHERE s.match_id = stat_matches.match_id AND ${hide.stay('s')})` : 'stays'} AS stays,
            bytes_sent AS sent, bytes_received AS received
     FROM stat_matches WHERE ended_at >= ? AND ended_at < ? AND ${closed('stat_matches')} ORDER BY ended_at DESC LIMIT ${RECENT_LIMIT}`,
  ).all(...current, open) as unknown as RecentRow[]);

  return {
    generatedAt: now,
    period,
    since,
    bucketMs,
    current: {
      ...latest,
      medianStayMs: median('duration_ms', 'stat_stays', hide.stay('stat_stays'), [...current]),
      medianLifeMs: lifeTimes.medianLifeMs,
      medianMatchMs: median('duration_ms', 'stat_matches', closed('stat_matches'), [...current, open]),
      medianTotalBytes: median('bytes_sent + bytes_received', 'stat_matches', closed('stat_matches'), [...current, open]),
    },
    previous: before,
    visits: { current: visitFigures(db, ...current, hide), previous: visitFigures(db, ...previous, hide) },
    guests: accountSplit(0),
    accounts: accountSplit(1),
    quick: kindSplit('quick'),
    custom: kindSplit('custom'),
    trend,
    recent,
  };
}
