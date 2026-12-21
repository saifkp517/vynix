import type { DatabaseSync } from 'node:sqlite';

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

interface RecentRow {
  matchId: string;
  endedAt: number;
  kind: string;
  durationMs: number;
  plannedMs: number;
  fullTime: number;
  stays: number;
  /** Null if the bandwidth could not be measured. */
  sent: number | null;
  received: number | null;
}

type Row = Record<string, number | null>;
const num = (value: unknown): number | null => (typeof value === 'number' ? value : null);

/**
 * Everything the stats page shows for the last `period` and the one before it, aggregated in SQL.
 * Matches belong to the period their match ended in, and so do their stays. Times are
 * milliseconds, bytes are bytes; null means nothing to average.
 */
export function summarize(db: DatabaseSync, period: Period, now: number) {
  const { spanMs, bucketMs } = PERIODS[period];
  const since = now - spanMs;
  const range = (from: number, to: number) => [from, to] as const;
  const current = range(since, now + 1);
  const previous = range(since - spanMs, since);

  const matchesIn = ([from, to]: readonly [number, number]) =>
    db.prepare(
      `SELECT COUNT(*) AS matches, SUM(full_time) AS fullTime,
              AVG(duration_ms) AS avgMatchMs, AVG(bytes_sent) AS avgSent,
              AVG(bytes_received) AS avgReceived, AVG(bytes_sent + bytes_received) AS avgTotal,
              COUNT(bytes_sent) AS measured
       FROM stat_matches WHERE ended_at >= ? AND ended_at < ?`,
    ).get(from, to) as Row;

  const staysIn = ([from, to]: readonly [number, number]) =>
    db.prepare(
      `SELECT COUNT(*) AS stays, AVG(s.duration_ms) AS avgStayMs
       FROM stat_stays s JOIN stat_matches m USING (match_id)
       WHERE m.ended_at >= ? AND m.ended_at < ?`,
    ).get(from, to) as Row;

  // Median of `expr` over a FROM/WHERE with two range parameters.
  const median = (expr: string, from: string, [lo, hi]: readonly [number, number]) =>
    num(
      (db.prepare(
        `WITH v AS (SELECT ${expr} AS x ${from} WHERE m.ended_at >= ? AND m.ended_at < ? AND ${expr} IS NOT NULL)
         SELECT AVG(x) AS median FROM (
           SELECT x FROM v ORDER BY x
           LIMIT 2 - (SELECT COUNT(*) FROM v) % 2 OFFSET (SELECT (COUNT(*) - 1) / 2 FROM v))`,
      ).get(lo, hi) as Row).median,
    );

  const totals = (r: Row, s: Row) => ({
    matches: r.matches ?? 0,
    fullTimeMatches: r.fullTime ?? 0,
    stays: s.stays ?? 0,
    avgStayMs: num(s.avgStayMs),
    avgMatchMs: num(r.avgMatchMs),
    avgSentBytes: num(r.avgSent),
    avgReceivedBytes: num(r.avgReceived),
    avgTotalBytes: num(r.avgTotal),
    /** Matches whose bandwidth could be measured. */
    measuredMatches: r.measured ?? 0,
  });

  const matchFrom = 'FROM stat_matches m';
  const stayFrom = 'FROM stat_stays s JOIN stat_matches m USING (match_id)';

  const latest = totals(matchesIn(current), staysIn(current));
  const before = totals(matchesIn(previous), staysIn(previous));

  const byAccount = db.prepare(
    `SELECT s.is_account AS isAccount, COUNT(*) AS stays, AVG(s.duration_ms) AS avgStayMs
     FROM stat_stays s JOIN stat_matches m USING (match_id)
     WHERE m.ended_at >= ? AND m.ended_at < ? GROUP BY s.is_account`,
  ).all(...current) as Row[];
  const accountSplit = (isAccount: number) => {
    const row = byAccount.find((r) => r.isAccount === isAccount);
    return { stays: row?.stays ?? 0, avgStayMs: num(row?.avgStayMs) };
  };

  const byKind = db.prepare(
    `SELECT kind, COUNT(*) AS matches, AVG(duration_ms) AS avgMatchMs, AVG(bytes_sent + bytes_received) AS avgTotal
     FROM stat_matches WHERE ended_at >= ? AND ended_at < ? GROUP BY kind`,
  ).all(...current) as unknown as (Row & { kind: string })[];
  const kindSplit = (kind: string) => {
    const row = byKind.find((r) => r.kind === kind);
    return { matches: row?.matches ?? 0, avgMatchMs: num(row?.avgMatchMs), avgTotalBytes: num(row?.avgTotal) };
  };

  // One entry per bar, oldest first; empty bars are kept so the chart keeps its shape.
  const buckets = Math.round(spanMs / bucketMs);
  const bucketRows = db.prepare(
    `SELECT CAST((m.ended_at - ?) / ? AS INTEGER) AS b, COUNT(DISTINCT m.match_id) AS matches,
            AVG(m.duration_ms) AS avgMatchMs, AVG(m.bytes_sent + m.bytes_received) AS avgTotal
     FROM stat_matches m WHERE m.ended_at >= ? AND m.ended_at < ? GROUP BY b`,
  ).all(since, bucketMs, ...current) as Row[];
  const stayBucketRows = db.prepare(
    `SELECT CAST((m.ended_at - ?) / ? AS INTEGER) AS b, AVG(s.duration_ms) AS avgStayMs
     FROM stat_stays s JOIN stat_matches m USING (match_id)
     WHERE m.ended_at >= ? AND m.ended_at < ? GROUP BY b`,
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
    `SELECT match_id AS matchId, ended_at AS endedAt, kind, duration_ms AS durationMs, planned_ms AS plannedMs,
            full_time AS fullTime, stays, bytes_sent AS sent, bytes_received AS received
     FROM stat_matches WHERE ended_at >= ? AND ended_at < ? ORDER BY ended_at DESC LIMIT ${RECENT_LIMIT}`,
  ).all(...current) as unknown as RecentRow[]).map((r) => ({ ...r, fullTime: r.fullTime === 1 }));

  return {
    generatedAt: now,
    period,
    since,
    bucketMs,
    current: {
      ...latest,
      medianStayMs: median('s.duration_ms', stayFrom, current),
      medianMatchMs: median('m.duration_ms', matchFrom, current),
      medianTotalBytes: median('m.bytes_sent + m.bytes_received', matchFrom, current),
    },
    previous: before,
    guests: accountSplit(0),
    accounts: accountSplit(1),
    quick: kindSplit('quick'),
    custom: kindSplit('custom'),
    trend,
    recent,
  };
}
