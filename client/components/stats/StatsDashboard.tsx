"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { INPUT, PRIMARY, SMALL } from "@/components/lobby/LobbyDialog";
import {
  fetchStats,
  loadHide,
  loadKey,
  PERIODS,
  saveHide,
  saveKey,
  StatsError,
  type HideSetting,
  type Period,
  type StatsSummary,
} from "@/lib/stats";
import { LiveNow, StatsView } from "./StatsView";

const REFRESH_MS = 30_000;

type Result = { data: StatsSummary; at: number };

/** Loads the numbers for `period` now, and again every 30 s while the tab is visible. `hide`: names to leave out. */
function useStats(key: string | null, period: Period, hide: string) {
  const [results, setResults] = useState<Record<string, Result>>({});
  const shown = `${period}|${hide}`;
  const [error, setError] = useState<StatsError | null>(null);
  const [updating, setUpdating] = useState(false);
  const [manual, setManual] = useState(0);
  const reset = useCallback(() => {
    setResults({});
    setError(null);
  }, []);

  useEffect(() => {
    if (!key) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const load = async () => {
      setUpdating(true);
      try {
        const data = await fetchStats(key, period, hide, abort.signal);
        saveKey(key); // remembered once it is known to work
        setResults((prev) => ({ ...prev, [shown]: { data, at: Date.now() } }));
        setError(null);
      } catch (err) {
        if (abort.signal.aborted) return;
        const failure = err instanceof StatsError ? err : new StatsError("server");
        setError(failure);
        if (failure.fatal) {
          setUpdating(false);
          return; // retrying changes nothing until the operator acts
        }
      }
      setUpdating(false);
      timer = setTimeout(load, REFRESH_MS);
    };
    // A hidden tab doesn't poll; coming back refreshes at once.
    const onVisible = () => {
      if (document.hidden) {
        clearTimeout(timer);
      } else {
        clearTimeout(timer);
        void load();
      }
    };

    document.addEventListener("visibilitychange", onVisible);
    if (!document.hidden) void load();
    return () => {
      abort.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [key, period, hide, shown, manual]);

  return {
    result: results[shown] as Result | undefined,
    error,
    updating,
    refresh: () => setManual((n) => n + 1),
    reset,
  };
}

export function StatsDashboard() {
  // undefined until the saved key has been looked up.
  const [key, setKey] = useState<string | null | undefined>(undefined);
  const [keyMessage, setKeyMessage] = useState<string | null>(null);
  const [period, setPeriod] = useState<Period>("24h");
  const [hide, setHide] = useState<HideSetting>({ on: false, names: "" });
  const stats = useStats(key ?? null, period, hide.on ? hide.names : "");
  const { error, reset } = stats;

  useEffect(() => {
    setHide(loadHide());
    setKey(loadKey());
  }, []);
  const changeHide = (next: HideSetting) => {
    saveHide(next);
    setHide(next);
  };

  // A wrong key is forgotten, and asked for again.
  useEffect(() => {
    if (error?.kind !== "bad_key") return;
    saveKey(null);
    reset();
    setKey(null);
    setKeyMessage("That key was not accepted. Check it against STATS_KEY on the server and try again.");
  }, [error, reset]);

  const forget = () => {
    saveKey(null);
    reset();
    setKeyMessage(null);
    setKey(null);
  };

  if (key === undefined) return <Page>{null}</Page>;
  if (!key) {
    return (
      <Page>
        <KeyForm
          message={keyMessage}
          onSubmit={(value) => {
            reset();
            setKeyMessage(null);
            setKey(value);
          }}
        />
      </Page>
    );
  }

  const { result, updating } = stats;
  const blocking = error && (error.fatal || !result) ? error : null;

  return (
    <Page>
      <header className="mb-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h1 className="font-display text-2xl font-medium text-white">
            Zentra stats
          </h1>
          <div className="flex items-center gap-2">
            <button type="button" onClick={stats.refresh} disabled={updating} className={`${SMALL} flex items-center gap-1.5`}>
              <RefreshCw className={`h-3.5 w-3.5 ${updating ? "animate-spin" : ""}`} aria-hidden />
              Refresh now
            </button>
            <button type="button" onClick={forget} className={SMALL}>
              Forget key
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <PeriodPicker value={period} onChange={setPeriod} />
          <p className="text-xs text-neutral-300">
            {result ? (
              <>
                Updated <time dateTime={new Date(result.at).toISOString()}>{new Date(result.at).toLocaleTimeString()}</time>
                {" · refreshes every 30 s"}
              </>
            ) : (
              "Not loaded yet"
            )}
            {/* Always takes its space, so refreshing never moves the page. */}
            <span className={`ml-2 inline-block w-20 text-emerald-300 transition-opacity ${updating ? "opacity-100" : "opacity-0"}`} aria-hidden>
              Updating…
            </span>
          </p>
        </div>
        <HidePicker value={hide} onChange={changeHide} unknown={result?.data.unknownNames ?? []} />
      </header>

      {blocking ? (
        <Problem error={blocking} onRetry={stats.refresh} onForget={forget} />
      ) : result ? (
        <>
          {error && (
            <p role="status" className="mb-4 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
              {error.kind === "unreachable"
                ? "Can't reach the game server right now, so these numbers may be out of date. Trying again automatically."
                : "The server had a problem answering, so these numbers may be out of date. Trying again automatically."}
            </p>
          )}
          <LiveNow live={result.data.live} />
          <StatsView data={result.data} period={period} now={result.at} />
        </>
      ) : (
        <p role="status" className="flex items-center gap-2 py-12 text-sm text-neutral-300">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading stats…
        </p>
      )}
    </Page>
  );
}

function Page({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-svh bg-neutral-950 px-4 py-6 text-neutral-100 sm:px-6">
      <div className="mx-auto max-w-6xl">{children}</div>
    </main>
  );
}

function KeyForm({ message, onSubmit }: { message: string | null; onSubmit: (key: string) => void }) {
  const [value, setValue] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (value.trim()) onSubmit(value.trim());
  };
  return (
    <form onSubmit={submit} className="mx-auto mt-[12svh] max-w-sm space-y-4 rounded-2xl border border-white/[0.08] bg-neutral-900/95 p-6">
      <h1 className="font-display text-xl font-medium text-white">Zentra stats</h1>
      <p className="text-sm text-neutral-300">
        Enter the stats key set on the game server (<code className="text-neutral-100">STATS_KEY</code>). This browser
        remembers it once it works; you can forget it from the page.
      </p>
      {message && <p role="alert" className="text-sm text-red-300">{message}</p>}
      <div>
        <label htmlFor="stats-key" className="mb-1.5 block text-xs text-neutral-300">Stats key</label>
        <input
          id="stats-key"
          type="password"
          autoComplete="off"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className={INPUT}
        />
      </div>
      <button type="submit" disabled={!value.trim()} className={`${PRIMARY} w-full py-2.5`}>
        Open dashboard
      </button>
    </form>
  );
}

/** Leaves out the operator's own testing. The names apply on Enter or on leaving the field, not on every letter. */
function HidePicker({ value, onChange, unknown }: { value: HideSetting; onChange: (h: HideSetting) => void; unknown: string[] }) {
  const [names, setNames] = useState(value.names);
  useEffect(() => setNames(value.names), [value.names]);
  const apply = () => {
    const tidy = names.split(",").map((n) => n.trim()).filter(Boolean).join(",");
    if (tidy !== value.names) onChange({ ...value, names: tidy });
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-neutral-200"
    >
      <label className="flex cursor-pointer items-center gap-2">
        <input
          type="checkbox"
          checked={value.on}
          onChange={(e) => onChange({ ...value, on: e.target.checked })}
          className="h-4 w-4 accent-emerald-400"
        />
        Hide my visits
      </label>
      {value.on && (
        <>
          <div className="w-64 max-w-full">
            <input
              aria-label="Usernames to hide, separated by commas"
              aria-describedby="hide-note"
              placeholder="Your usernames, with commas"
              autoComplete="off"
              value={names}
              onChange={(e) => setNames(e.target.value)}
              onBlur={apply}
              className={INPUT}
            />
          </div>
          <p id="hide-note" role="status" className={`text-xs ${unknown.length ? "text-amber-200" : "text-neutral-300"}`}>
            {unknown.length
              ? `No account called ${unknown.join(", ")}.`
              : "Only visits made while logged in. “Open now” still includes you."}
          </p>
        </>
      )}
    </form>
  );
}

function PeriodPicker({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  return (
    <fieldset className="flex items-center gap-2">
      <legend className="sr-only">Period</legend>
      <span aria-hidden className="text-xs text-neutral-300">Last</span>
      <div className="flex overflow-hidden rounded-full border border-white/[0.12]">
        {PERIODS.map((p) => (
          <label
            key={p.id}
            className="cursor-pointer px-3.5 py-1.5 text-sm text-neutral-200 has-[:checked]:bg-emerald-400/15 has-[:checked]:font-semibold has-[:checked]:text-emerald-300 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-emerald-400/70"
          >
            <input
              type="radio"
              name="period"
              value={p.id}
              checked={value === p.id}
              onChange={() => onChange(p.id)}
              className="sr-only"
            />
            {p.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const PROBLEMS: Record<string, { title: string; body: string }> = {
  not_configured: {
    title: "Stats aren’t switched on for this server",
    body: "The game server has no STATS_KEY, so it refuses every stats request. Set STATS_KEY in the server’s environment file, restart the server, then try again (README: “Stats dashboard”).",
  },
  no_database: {
    title: "The stats database isn’t available",
    body: "The server is running but can’t open its SQLite file, so nothing is being recorded or read. Check the server log for “Stats are off” and the ACCOUNTS_DB setting, then try again.",
  },
  rate_limited: {
    title: "Too many wrong keys",
    body: "This network entered a wrong key too many times. Wait 15 minutes, then try again.",
  },
  unreachable: {
    title: "Can’t reach the game server",
    body: "Check that the server is running and this device is online. This page keeps trying every 30 seconds; you can also try now.",
  },
  server: {
    title: "The server had a problem",
    body: "It answered with an error. Check the server log, then try again. This page keeps trying every 30 seconds.",
  },
};

function Problem({ error, onRetry, onForget }: { error: StatsError; onRetry: () => void; onForget: () => void }) {
  const { title, body } = PROBLEMS[error.kind] ?? PROBLEMS.server;
  return (
    <section role="alert" className="max-w-xl space-y-3 rounded-2xl border border-white/[0.08] bg-neutral-900/95 p-6">
      <h2 className="font-display text-lg font-medium text-white">{title}</h2>
      <p className="text-sm text-neutral-300">{body}</p>
      <div className="flex gap-2">
        <button type="button" onClick={onRetry} className={SMALL}>Try again</button>
        {error.kind === "rate_limited" && <button type="button" onClick={onForget} className={SMALL}>Use a different key</button>}
      </div>
    </section>
  );
}

