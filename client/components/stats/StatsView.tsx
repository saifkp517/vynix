import type { ReactNode } from "react";
import Link from "next/link";
import {
  describeChange,
  formatAgo,
  formatBytes,
  formatDuration,
  PERIODS,
  type Period,
  type StatsSummary,
} from "@/lib/stats";

const CARD = "rounded-2xl border border-white/[0.08] bg-white/[0.03] p-5";
const FEW_MATCHES = 5;

/** Matches in progress. The averages below leave them out until they end. */
export function LiveNow({ live }: { live: StatsSummary["live"] }) {
  const { matches, players, longestMs } = live;
  return (
    <p className="mb-4 flex items-baseline gap-2 text-sm text-neutral-300">
      <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${matches ? "bg-emerald-400" : "bg-neutral-600"}`} />
      {matches === 0 ? (
        "No matches running right now"
      ) : (
        <span>
          <span className="font-semibold text-white">
            {matches} {matches === 1 ? "match" : "matches"} running now
          </span>
          {` · ${players} ${players === 1 ? "player" : "players"} · ${matches === 1 ? "" : "longest "}${formatDuration(longestMs)} so far. Counted below once ${matches === 1 ? "it ends" : "they end"}.`}
        </span>
      )}
    </p>
  );
}

/** The dashboard body for one period's numbers. `now` is when they were fetched. */
export function StatsView({ data, period, now }: { data: StatsSummary; period: Period; now: number }) {
  const { current, previous } = data;
  const label = PERIODS.find((p) => p.id === period)!.label;
  const bars = (pick: (t: StatsSummary["trend"][number]) => number | null, format: (n: number) => string, what: string) => (
    <Bars
      values={data.trend.map(pick)}
      starts={data.trend.map((t) => t.start)}
      bucketMs={data.bucketMs}
      format={format}
      what={what}
      periodLabel={label}
    />
  );

  if (current.matches === 0) {
    return (
      <section className={`${CARD} max-w-xl space-y-2`}>
        <h2 className="font-display text-lg font-medium text-white">No finished matches in the last {label}</h2>
        <p className="text-sm text-neutral-300">
          A match shows up here when it ends, so one still running isn’t counted yet. Try a longer period, or check back
          after the next match. If matches have been played and nothing appears, check the server log for “Stats”.
        </p>
      </section>
    );
  }

  const fullPercent = Math.round((current.fullTimeMatches / current.matches) * 100);
  const unmeasured = current.matches - current.measuredMatches;

  return (
    <div className="space-y-6">
      {current.matches < FEW_MATCHES && (
        <p role="note" className="text-sm text-amber-200">
          Only {current.matches} {current.matches === 1 ? "match" : "matches"} in this period, so the averages can swing a lot.
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card
          title="Time a player spends in a match"
          value={formatDuration(current.avgStayMs)}
          detail={`Typical (median): ${formatDuration(current.medianStayMs)}`}
          basis={`Average of ${current.stays} ${current.stays === 1 ? "stay" : "stays"} in ${current.matches} ${current.matches === 1 ? "match" : "matches"}`}
          change={describeChange(current.avgStayMs, previous.avgStayMs, label)}
          definition="From the match start, or from joining late, until the player left or the match ended. Guests count; bots and waiting-room time don’t. Leaving and rejoining makes two stays."
        >
          {bars((t) => t.avgStayMs, formatDuration, "Average stay")}
          <dl className="mt-4 space-y-2 text-sm">
            <Split name="Guests" ms={data.guests.avgStayMs} count={data.guests.stays} other={data.accounts.avgStayMs} />
            <Split name="Accounts" ms={data.accounts.avgStayMs} count={data.accounts.stays} other={data.guests.avgStayMs} />
          </dl>
        </Card>

        <Card
          title="Match length"
          value={formatDuration(current.avgMatchMs)}
          detail={`Typical (median): ${formatDuration(current.medianMatchMs)}`}
          basis={`Average of ${current.matches} ${current.matches === 1 ? "match" : "matches"} · ${fullPercent}% ran to full time`}
          change={describeChange(current.avgMatchMs, previous.avgMatchMs, label)}
          definition="Real time from start until the match ended, including ones that ended early because everyone left. Waiting rooms that never started aren’t matches."
        >
          {bars((t) => t.avgMatchMs, formatDuration, "Average match length")}
        </Card>

        <Card
          title="Data per match"
          value={formatBytes(current.avgTotalBytes)}
          detail={`Sent ${formatBytes(current.avgSentBytes)} · received ${formatBytes(current.avgReceivedBytes)} · typical (median) ${formatBytes(current.medianTotalBytes)}`}
          basis={`Average of ${current.measuredMatches} ${current.measuredMatches === 1 ? "match" : "matches"}${unmeasured ? ` (${unmeasured} couldn’t be measured)` : ""}`}
          change={describeChange(current.avgTotalBytes, previous.avgTotalBytes, label)}
          definition="Everything the server sent to and received from the match’s real players while it ran, all players added together. Network overhead (TLS, TCP/IP) isn’t included, so the real figure is a little higher."
        >
          {bars((t) => t.avgTotalBytes, formatBytes, "Average data per match")}
        </Card>
      </div>

      <section aria-labelledby="kinds" className={CARD}>
        <h2 id="kinds" className="mb-3 font-display text-base font-medium text-white">Quick matches and player-made rooms</h2>
        <Scroll label="Quick matches versus player-made rooms">
          <table className="w-full min-w-[28rem] text-left text-sm">
            <thead className="text-xs text-neutral-300">
              <tr>
                <th scope="col" className="py-1.5 pr-4 font-normal">Type</th>
                <th scope="col" className="py-1.5 pr-4 font-normal">Matches</th>
                <th scope="col" className="py-1.5 pr-4 font-normal">Average length</th>
                <th scope="col" className="py-1.5 font-normal">Average data</th>
              </tr>
            </thead>
            <tbody>
              {([["Quick match", data.quick], ["Player-made room", data.custom]] as const).map(([name, k]) => (
                <tr key={name} className="border-t border-white/[0.06]">
                  <th scope="row" className="py-2 pr-4 font-normal text-neutral-100">{name}</th>
                  <td className="py-2 pr-4 tabular-nums">{k.matches}</td>
                  <td className="py-2 pr-4 tabular-nums">{formatDuration(k.avgMatchMs)}</td>
                  <td className="py-2 tabular-nums">{formatBytes(k.avgTotalBytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      </section>

      <section aria-labelledby="recent" className={CARD}>
        <h2 id="recent" className="mb-3 font-display text-base font-medium text-white">Latest matches</h2>
        <Scroll label="Latest matches">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="text-xs text-neutral-300">
              <tr>
                {["Ended", "Type", "Length", "Stays", "Sent", "Received", "Replay", "Note"].map((h) => (
                  <th key={h} scope="col" className="py-1.5 pr-4 font-normal">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.recent.map((m) => {
                const total = m.sent === null || m.received === null ? null : m.sent + m.received;
                const heavy =
                  total !== null && current.matches >= FEW_MATCHES && current.medianTotalBytes !== null && total > 2 * current.medianTotalBytes;
                return (
                  <tr key={m.matchId} className="border-t border-white/[0.06] align-top">
                    <td className="py-2 pr-4 whitespace-nowrap">
                      {new Date(m.endedAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                      <span className="ml-1.5 text-xs text-neutral-400">{formatAgo(now - m.endedAt)}</span>
                    </td>
                    <td className="py-2 pr-4 whitespace-nowrap">{m.kind === "quick" ? "Quick match" : "Player-made room"}</td>
                    <td className="py-2 pr-4 whitespace-nowrap tabular-nums">{formatDuration(m.durationMs)}</td>
                    <td className="py-2 pr-4 tabular-nums">{m.stays}</td>
                    <td className="py-2 pr-4 whitespace-nowrap tabular-nums">{formatBytes(m.sent)}</td>
                    <td className="py-2 pr-4 whitespace-nowrap tabular-nums">{formatBytes(m.received)}</td>
                    <td className="py-2 pr-4 whitespace-nowrap">
                      {m.hasReplay ? (
                        <Link
                          href={`/stats/replay/${m.matchId}`}
                          className="rounded text-emerald-300 underline underline-offset-2 hover:text-emerald-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
                        >
                          Watch
                        </Link>
                      ) : (
                        <span className="text-neutral-400">None</span>
                      )}
                    </td>
                    <td className="py-2 text-neutral-200">
                      {[!m.fullTime && "Ended early", heavy && "More data than usual"].filter(Boolean).join(" · ")}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Scroll>
      </section>
    </div>
  );
}

function Card({
  title, value, detail, basis, change, definition, children,
}: {
  title: string; value: string; detail: string; basis: string; change: string; definition: string; children: ReactNode;
}) {
  return (
    <section className={`${CARD} flex flex-col`}>
      <h2 className="text-sm text-neutral-300">{title}</h2>
      <p className="mt-1 font-display text-4xl font-semibold tabular-nums text-white">{value}</p>
      <p className="mt-1 text-sm text-neutral-200">{detail}</p>
      <p className="mt-0.5 text-xs text-neutral-300">{basis}</p>
      {change && <p className="mt-2 text-sm text-neutral-100">{change}</p>}
      <div className="mt-4">{children}</div>
      <p className="mt-auto pt-4 text-xs text-neutral-400">{definition}</p>
    </section>
  );
}

// A row with a bar sized against the other row: the number is always written out too.
function Split({ name, ms, count, other }: { name: string; ms: number | null; count: number; other: number | null }) {
  const top = Math.max(ms ?? 0, other ?? 0);
  return (
    <div>
      <div className="flex flex-wrap justify-between gap-x-3">
        <dt className="text-neutral-200">{name}</dt>
        <dd className="tabular-nums text-neutral-100">
          {formatDuration(ms)} <span className="text-xs text-neutral-400">· {count} {count === 1 ? "stay" : "stays"}</span>
        </dd>
      </div>
      <div className="mt-1 h-1.5 rounded-full bg-white/[0.06]" aria-hidden>
        <div className="h-full rounded-full bg-emerald-400/70" style={{ width: `${top && ms ? Math.max(2, (ms / top) * 100) : 0}%` }} />
      </div>
    </div>
  );
}

function when(start: number) {
  return new Date(start).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** One bar per time slot, oldest on the left. Empty slots stay as dots. */
function Bars({
  values, starts, bucketMs, format, what, periodLabel,
}: {
  values: (number | null)[]; starts: number[]; bucketMs: number; format: (n: number) => string; what: string; periodLabel: string;
}) {
  const real = values.filter((v): v is number => v !== null);
  if (real.length < 2) {
    return <p className="text-xs text-neutral-400">Not enough data for a trend yet.</p>;
  }
  const max = Math.max(...real);
  const min = Math.min(...real);
  return (
    <figure>
      <div
        role="img"
        aria-label={`${what} over the last ${periodLabel}, one bar per ${bucketMs < 24 * 3_600_000 ? "hour" : "day"}, oldest first. Lowest ${format(min)}, highest ${format(max)}.`}
        className="flex h-14 items-end gap-px"
      >
        {values.map((v, i) =>
          v === null ? (
            <div key={starts[i]} className="flex-1 self-end border-b border-dotted border-white/25" />
          ) : (
            <div
              key={starts[i]}
              title={`${when(starts[i])}: ${format(v)}`}
              className="flex-1 rounded-t-sm bg-emerald-400/70"
              style={{ height: `${Math.max(6, (v / max) * 100)}%` }}
            />
          ),
        )}
      </div>
      <figcaption className="mt-1 flex justify-between text-xs text-neutral-400">
        <span>{periodLabel} ago</span>
        <span>Highest {format(max)}</span>
        <span>Now</span>
      </figcaption>
    </figure>
  );
}

// Wide tables scroll sideways on a phone; the region can be focused to scroll it with the keyboard.
function Scroll({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className="overflow-x-auto rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
    >
      {children}
    </div>
  );
}
