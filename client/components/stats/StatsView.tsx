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
const FEW_STAYS = 5;

/** Arenas open now. The averages below leave them out until they close. */
export function LiveNow({ live }: { live: StatsSummary["live"] }) {
  const { matches, players, longestMs } = live;
  return (
    <p className="mb-4 flex items-baseline gap-2 text-sm text-neutral-300">
      <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${matches ? "bg-emerald-400" : "bg-neutral-600"}`} />
      {matches === 0 ? (
        "No arenas open right now"
      ) : (
        <span>
          <span className="font-semibold text-white">
            {matches} {matches === 1 ? "arena" : "arenas"} open now
          </span>
          {` · ${players} ${players === 1 ? "player" : "players"} · ${matches === 1 ? "" : "longest "}${formatDuration(longestMs)} so far.`}
        </span>
      )}
    </p>
  );
}

/** How visits went, as opposed to how long they lasted. */
function Visits({ visits: { current, previous }, label }: { visits: StatsSummary["visits"]; label: string }) {
  const { visits } = current;
  if (!visits) return null;
  const percent = (part: number, of: number) => `${Math.round((part / of) * 100)}%`;
  const perVisit = (f: typeof current) => `${(f.avgKills ?? 0).toFixed(1)} / ${(f.avgDeaths ?? 0).toFixed(1)}`;
  const before = (value: () => string) =>
    previous.visits ? `Was ${value()} in the previous ${label}.` : `Nothing to compare with in the previous ${label}.`;
  const basis = `Of ${visits} ${visits === 1 ? "visit" : "visits"}`;
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <Card
        title="Left within a minute"
        value={percent(current.short, visits)}
        detail={`${current.short} ${current.short === 1 ? "visit" : "visits"}`}
        basis={basis}
        change={before(() => percent(previous.short, previous.visits))}
        definition="A high share points at the first impression: controls, lag or confusion."
      />
      <Card
        title="Met another person"
        value={percent(current.together, visits)}
        detail={`${current.together} ${current.together === 1 ? "visit" : "visits"}`}
        basis={basis}
        change={before(() => percent(previous.together, previous.visits))}
        definition="In the arena at the same time as another real player, not only bots. Meeting a hidden account counts."
      />
      <Card
        title="Kills / deaths per visit"
        value={perVisit(current)}
        detail={`${current.noFight} with neither`}
        basis={basis}
        change={before(() => perVisit(previous))}
        definition="Few kills and many deaths suggest the bots are too hard. Neither suggests they never got into it."
      />
    </div>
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

  if (current.matches === 0 && current.stays === 0) {
    return (
      <section className={`${CARD} max-w-xl space-y-2`}>
        <h2 className="font-display text-lg font-medium text-white">No visits ended in the last {label}</h2>
        <p className="text-sm text-neutral-300">
          A visit shows up here when the player leaves. Try a longer period, or check back later. If people have played
          and nothing appears, check the server log for “Stats”.
        </p>
      </section>
    );
  }

  const unmeasured = current.matches - current.measuredMatches;

  return (
    <div className="space-y-6">
      {current.stays < FEW_STAYS && (
        <p role="note" className="text-sm text-amber-200">
          Only {current.stays} {current.stays === 1 ? "visit" : "visits"} in this period, so the averages can swing a lot.
        </p>
      )}

      <Visits visits={data.visits} label={label} />

      <div className="grid gap-4 md:grid-cols-2">
        <Card
          title="Visit length"
          value={formatDuration(current.avgStayMs)}
          detail={`Typical (median): ${formatDuration(current.medianStayMs)}`}
          basis={`Average of ${current.stays} ${current.stays === 1 ? "visit" : "visits"}`}
          change={describeChange(current.avgStayMs, previous.avgStayMs, label)}
          definition="From entering an arena until leaving it, or until a minute after dropping out for good. Guests count; bots and waiting-room time don’t. Coming back within the minute is the same visit."
        >
          {bars((t) => t.avgStayMs, formatDuration, "Average visit")}
          <dl className="mt-4 space-y-2 text-sm">
            <Split name="Guests" ms={data.guests.avgStayMs} count={data.guests.stays} other={data.accounts.avgStayMs} />
            <Split name="Accounts" ms={data.accounts.avgStayMs} count={data.accounts.stays} other={data.guests.avgStayMs} />
          </dl>
        </Card>

        <Card
          title="Life length"
          value={formatDuration(current.avgLifeMs)}
          detail={`Typical (median): ${formatDuration(current.medianLifeMs)}`}
          basis={`Average of ${current.lives} ${current.lives === 1 ? "life" : "lives"}`}
          change={describeChange(current.avgLifeMs, previous.avgLifeMs, label)}
          definition="From spawning until dying or leaving. Guests count; bots don’t."
        />

        <Card
          title="Arena length"
          value={formatDuration(current.avgMatchMs)}
          detail={`Typical (median): ${formatDuration(current.medianMatchMs)}`}
          basis={`Average of ${current.matches} ${current.matches === 1 ? "arena" : "arenas"}`}
          change={describeChange(current.avgMatchMs, previous.avgMatchMs, label)}
          definition="From opening until the last real player left. Arenas still open aren’t counted yet, nor are waiting rooms that never started."
        >
          {bars((t) => t.avgMatchMs, formatDuration, "Average arena length")}
        </Card>

        <Card
          title="Data per arena"
          value={formatBytes(current.avgTotalBytes)}
          detail={`Sent ${formatBytes(current.avgSentBytes)} · received ${formatBytes(current.avgReceivedBytes)} · typical (median) ${formatBytes(current.medianTotalBytes)}`}
          basis={`Average of ${current.measuredMatches} ${current.measuredMatches === 1 ? "arena" : "arenas"}${unmeasured ? ` (${unmeasured} couldn’t be measured)` : ""}`}
          change={describeChange(current.avgTotalBytes, previous.avgTotalBytes, label)}
          definition="Everything the server sent to and received from the arena’s real players while it was open, all players added together. Network overhead (TLS, TCP/IP) isn’t included, so the real figure is a little higher."
        >
          {bars((t) => t.avgTotalBytes, formatBytes, "Average data per arena")}
        </Card>
      </div>

      <section aria-labelledby="kinds" className={CARD}>
        <h2 id="kinds" className="mb-3 font-display text-base font-medium text-white">Public arenas and player-made rooms</h2>
        <Scroll label="Public arenas versus player-made rooms">
          <table className="w-full min-w-[28rem] text-left text-sm">
            <thead className="text-xs text-neutral-300">
              <tr>
                <th scope="col" className="py-1.5 pr-4 font-normal">Type</th>
                <th scope="col" className="py-1.5 pr-4 font-normal">Arenas</th>
                <th scope="col" className="py-1.5 pr-4 font-normal">Average length</th>
                <th scope="col" className="py-1.5 font-normal">Average data</th>
              </tr>
            </thead>
            <tbody>
              {([["Public arena", data.quick], ["Player-made room", data.custom]] as const).map(([name, k]) => (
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
        <h2 id="recent" className="mb-3 font-display text-base font-medium text-white">Latest arenas</h2>
        <Scroll label="Latest arenas">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="text-xs text-neutral-300">
              <tr>
                {["Closed", "Type", "Length", "Visits", "Sent", "Received", "Note"].map((h) => (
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
                    <td className="py-2 pr-4 whitespace-nowrap">{m.kind === "quick" ? "Public arena" : "Player-made room"}</td>
                    <td className="py-2 pr-4 whitespace-nowrap tabular-nums">{formatDuration(m.durationMs)}</td>
                    <td className="py-2 pr-4 tabular-nums">{m.stays}</td>
                    <td className="py-2 pr-4 whitespace-nowrap tabular-nums">{formatBytes(m.sent)}</td>
                    <td className="py-2 pr-4 whitespace-nowrap tabular-nums">{formatBytes(m.received)}</td>
                    <td className="py-2 text-neutral-200">
                      {heavy && "More data than usual"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Scroll>
      </section>

      <section aria-labelledby="recordings" className={CARD}>
        <h2 id="recordings" className="mb-1 font-display text-base font-medium text-white">Replays</h2>
        <p className="mb-3 text-sm text-neutral-300">Arenas are recorded in five-minute pieces, kept for an hour.</p>
        {data.recordings.length ? (
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {data.recordings.map((r) => (
              <li key={r.id} className="whitespace-nowrap">
                <Link
                  href={`/stats/replay/${r.id}`}
                  className="rounded text-emerald-300 underline underline-offset-2 hover:text-emerald-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
                >
                  {new Date(r.startedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </Link>
                <span className="ml-1.5 text-xs text-neutral-400">
                  {r.kind === "quick" ? "Public arena" : "Player-made room"}, {formatDuration(r.endedAt - r.startedAt)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-neutral-400">None right now.</p>
        )}
      </section>
    </div>
  );
}

function Card({
  title, value, detail, basis, change, definition, children,
}: {
  title: string; value: string; detail: string; basis: string; change: string; definition: string; children?: ReactNode;
}) {
  return (
    <section className={`${CARD} flex flex-col`}>
      <h2 className="text-sm text-neutral-300">{title}</h2>
      <p className="mt-1 font-display text-4xl font-semibold tabular-nums text-white">{value}</p>
      <p className="mt-1 text-sm text-neutral-200">{detail}</p>
      <p className="mt-0.5 text-xs text-neutral-300">{basis}</p>
      {change && <p className="mt-2 text-sm text-neutral-100">{change}</p>}
      {children && <div className="mt-4">{children}</div>}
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
          {formatDuration(ms)} <span className="text-xs text-neutral-400">· {count} {count === 1 ? "visit" : "visits"}</span>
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
