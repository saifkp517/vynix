"use client";

// The logged-in player's own record. (/stats is the operator's dashboard.)

import { useCallback, useEffect, useState } from "react";

import { Screen } from "@/components/menu/Frame";
import { Button, Panel, Spinner } from "@/components/ui";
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
            <Button variant="secondary" onClick={onPlay}>Back</Button>
            <Button onClick={onLogIn} data-opens="account" className="flex-1">Log in</Button>
          </>
        ) : (
          <Button onClick={onPlay} className="flex-1">Play</Button>
        )
      }
    >
      {guest ? (
        <Message>Log in to track your stats.</Message>
      ) : error ? (
        <Message>
          <span role="alert">{error}</span>
          <Button size="sm" variant="secondary" onClick={load}>Try again</Button>
        </Message>
      ) : !stats ? (
        <Message><Spinner label="Loading…" /></Message>
      ) : (
        <Record stats={stats} />
      )}
    </Screen>
  );
}

function Message({ children }: { children: React.ReactNode }) {
  return (
    <Panel title="Your stats" className="w-full max-w-md p-5 landscape:max-w-sm short:p-3">
      <div className="flex flex-col items-start gap-3 text-moon-haze">{children}</div>
    </Panel>
  );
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
    <div className="flex w-full max-w-3xl flex-col gap-3 short:gap-2">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 short:gap-2">
        {tiles.map(([label, value]) => (
          <div key={label} className={`rounded-moon border border-moon-line bg-moon-raised/95 flex flex-col-reverse px-4 py-3 short:py-1.5`}>
            <dt className="text-xs text-moon-mute">{label}</dt>
            <dd className="text-2xl font-medium tabular-nums short:text-xl">{value}</dd>
          </div>
        ))}
      </dl>
      {!played ? (
        <p className={`rounded-moon border border-moon-line bg-moon-raised/95 px-4 py-8 text-center text-sm text-moon-haze short:py-4`}>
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
    <Panel title={title}>
      <ol aria-label={`${title}, oldest first`} className="flex h-40 items-stretch gap-1.5 short:h-24">
        {/* Always ten columns, so one visit isn't one huge bar. */}
        {Array.from({ length: CHART_VISITS }, (_, i) => {
          const visit = visits[i];
          if (!visit) return <li key={i} aria-hidden className="flex-1 border-b border-moon-line" />;
          return (
            <li key={visit.id} title={`${visit.score} points, ${ago(visit.endedAt)}`} className="group flex min-w-0 flex-1 flex-col justify-end border-b border-moon-line">
              <span className="pb-1 text-center text-[10px] tabular-nums text-moon-haze">{visit.score}</span>
              <span className="flex min-h-0 flex-1 items-end justify-center">
                <span
                  aria-hidden
                  className="w-full max-w-6 rounded-t bg-moon-slate transition-colors group-hover:bg-moon-white"
                  style={{ height: `${Math.max(1, (visit.score / top) * 100)}%` }}
                />
              </span>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

function Recent({ visits }: { visits: VisitRecord[] }) {
  return (
    <Panel title="Recent visits">
      <div tabIndex={0} aria-label="Recent visits" role="region" className="max-h-44 overflow-y-auto rounded-moon moon-focus moon-scroll short:max-h-24">
        <table className="w-full text-right text-sm tabular-nums">
          <thead className="sticky top-0 bg-moon-raised text-[11px] text-moon-mute">
            <tr>
              <th scope="col" className="py-1 text-left font-normal">Best life</th>
              <th scope="col" className="font-normal">Kills</th>
              <th scope="col" className="font-normal">Deaths</th>
              <th scope="col" className="font-normal">Assists</th>
              <th scope="col" className="font-normal">When</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-moon-line">
            {visits.map((m) => (
              <tr key={m.id}>
                <td className="py-1.5 text-left font-medium">{m.score}</td>
                <td>{m.kills}</td>
                <td>{m.deaths}</td>
                <td>{m.assists}</td>
                <td className="whitespace-nowrap text-xs text-moon-mute">{ago(m.endedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
