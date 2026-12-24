"use client";

// The logged-in player's own record. (/stats is the operator's dashboard.)

import { useCallback, useEffect, useState } from "react";

import { Screen } from "@/components/menu/Frame";
import { PANEL, PRIMARY, SECONDARY, SMALL } from "@/components/menu/theme";
import { useAccountStore } from "@/hooks/useAccountStore";
import { AccountError, fetchMyStats, type VisitRecord, type MyStats } from "@/lib/accounts";

const CHART_VISITS = 10;

const UNITS = [
  ["year", 31_536_000_000],
  ["month", 2_592_000_000],
  ["week", 604_800_000],
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
] as const;
const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto", style: "short" });

function ago(time: number) {
  const passed = Date.now() - time;
  const unit = UNITS.find(([, ms]) => passed >= ms);
  return unit ? relative.format(-Math.floor(passed / unit[1]), unit[0]) : "just now";
}

export function PlayerStatsScreen({ onPlay, onLogIn }: { onPlay: () => void; onLogIn: () => void }) {
  const accountId = useAccountStore((s) => s.account?.id);
  const [stats, setStats] = useState<MyStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setStats(await fetchMyStats());
    } catch (err) {
      if (err instanceof AccountError && err.status === 401) setExpired(true);
      else setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    }
  }, []);

  useEffect(() => {
    setStats(null);
    setExpired(false);
    if (accountId) void load();
  }, [accountId, load]);

  const guest = !accountId || expired;

  return (
    <Screen
      title="Your stats"
      bar={
        guest ? (
          <>
            <button type="button" onClick={onPlay} className={SECONDARY}>
              Back
            </button>
            <button type="button" onClick={onLogIn} data-opens="account" className={`${PRIMARY} flex-1 sm:w-72 sm:flex-none`}>
              Log in
            </button>
          </>
        ) : (
          <button type="button" onClick={onPlay} className={`${PRIMARY} flex-1 sm:w-72 sm:flex-none`}>
            Play
          </button>
        )
      }
    >
      {guest ? (
        <Message>Log in to track your stats.</Message>
      ) : error ? (
        <Message>
          <span role="alert">{error}</span>
          <button type="button" onClick={load} className={SMALL}>Try again</button>
        </Message>
      ) : !stats ? (
        <Message><span role="status">Loading…</span></Message>
      ) : (
        <Record stats={stats} />
      )}
    </Screen>
  );
}

function Message({ children }: { children: React.ReactNode }) {
  return <div className={`${PANEL} m-auto flex flex-col items-center gap-3 px-8 py-6 text-center text-sm text-neutral-200`}>{children}</div>;
}

function Record({ stats: { totals, recent } }: { stats: MyStats }) {
  const played = totals.visits > 0;
  const tiles = [
    ["Visits", totals.visits],
    ["Kills", totals.kills],
    // Without a death yet the ratio is just the kills.
    ["K/D", played ? (totals.kills / Math.max(1, totals.deaths)).toFixed(2) : "–"],
    ["All-time best", played ? totals.bestLife : "–"],
  ] as const;

  return (
    <div className="m-auto flex w-full max-w-4xl flex-col gap-3 short:gap-2">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 short:gap-2">
        {tiles.map(([label, value]) => (
          <div key={label} className={`${PANEL} flex flex-col-reverse px-4 py-3 short:py-1.5`}>
            <dt className="text-xs text-neutral-400">{label}</dt>
            <dd className="font-display text-3xl font-medium tabular-nums short:text-xl">{value}</dd>
          </div>
        ))}
      </dl>
      {!played ? (
        <p className={`${PANEL} px-4 py-8 text-center text-sm text-neutral-300 short:py-4`}>
          Nothing here yet. Play, and it shows up here.
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 short:gap-2">
          <ScoreChart visits={recent.slice(0, CHART_VISITS).reverse()} />
          <Recent visits={recent} />
        </div>
      )}
    </div>
  );
}

/** Oldest on the left. */
function ScoreChart({ visits }: { visits: VisitRecord[] }) {
  const top = Math.max(1, ...visits.map((m) => m.score));
  const title = visits.length === 1 ? "Best life, last visit" : `Best life, last ${visits.length} visits`;
  return (
    <section className={`${PANEL} flex min-w-0 flex-col p-4 short:p-2.5`}>
      <h2 className="text-xs text-neutral-400">{title}</h2>
      <ol aria-label={`${title}, oldest first`} className="mt-3 flex h-40 flex-1 items-stretch gap-1.5 short:mt-1 short:h-24">
        {/* Always ten columns, so one visit isn't one huge bar. */}
        {Array.from({ length: CHART_VISITS }, (_, i) => {
          const visit = visits[i];
          if (!visit) return <li key={i} aria-hidden className="flex-1 border-b border-white/15" />;
          return (
            <li key={visit.id} title={`${visit.score} points, ${ago(visit.endedAt)}`} className="group flex min-w-0 flex-1 flex-col justify-end border-b border-white/15">
              <span className="pb-1 text-center text-[10px] tabular-nums text-neutral-300">{visit.score}</span>
              <span className="flex min-h-0 flex-1 items-end justify-center">
                <span
                  aria-hidden
                  className="w-full max-w-6 rounded-t bg-white/60 transition-colors group-hover:bg-white"
                  style={{ height: `${Math.max(1, (visit.score / top) * 100)}%` }}
                />
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Recent({ visits }: { visits: VisitRecord[] }) {
  return (
    <section className={`${PANEL} flex min-w-0 flex-col p-4 short:p-2.5`}>
      <h2 className="text-xs text-neutral-400">Recent visits</h2>
      <div tabIndex={0} aria-label="Recent visits" role="region" className="mt-2 max-h-44 overflow-y-auto rounded short:mt-1 short:max-h-24">
        <table className="w-full text-right text-sm tabular-nums">
          <thead className="sticky top-0 bg-neutral-950 text-[11px] text-neutral-400">
            <tr>
              <th scope="col" className="py-1 text-left font-normal">Best life</th>
              <th scope="col" className="font-normal">Kills</th>
              <th scope="col" className="font-normal">Deaths</th>
              <th scope="col" className="font-normal">Assists</th>
              <th scope="col" className="font-normal">When</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {visits.map((m) => (
              <tr key={m.id}>
                <td className="py-1.5 text-left font-semibold">{m.score}</td>
                <td>{m.kills}</td>
                <td>{m.deaths}</td>
                <td>{m.assists}</td>
                <td className="whitespace-nowrap text-xs text-neutral-400">{ago(m.endedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
