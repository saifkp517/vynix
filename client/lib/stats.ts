// Calls to the game server's operator-only /stats endpoint, plus the saved key.
// The key is typed in by the operator and kept in this browser only: it is never
// in the code, the URL or a cookie.
import { SERVER_URL as API_URL } from "@/lib/serverUrl";
const KEY_STORAGE = "statsKey";
const HIDE_STORAGE = "statsHide";

export type Period = "24h" | "7d" | "30d";
export const PERIODS: { id: Period; label: string }[] = [
  { id: "24h", label: "24 hours" },
  { id: "7d", label: "7 days" },
  { id: "30d", label: "30 days" },
];

interface Totals {
  matches: number;
  stays: number;
  avgStayMs: number | null;
  lives: number;
  avgLifeMs: number | null;
  avgMatchMs: number | null;
  avgSentBytes: number | null;
  avgReceivedBytes: number | null;
  avgTotalBytes: number | null;
  /** Arenas whose bandwidth could be measured. */
  measuredMatches: number;
}

export interface VisitFigures {
  visits: number;
  /** Under a minute. */
  short: number;
  /** Neither killed nor died. */
  noFight: number;
  avgKills: number | null;
  avgDeaths: number | null;
  /** In the arena at the same time as another real player. */
  together: number;
}

export interface StatsSummary {
  generatedAt: number;
  period: Period;
  since: number;
  bucketMs: number;
  /** Arenas open now ("matches" throughout), not part of any average. */
  live: { matches: number; players: number; longestMs: number | null };
  current: Totals & {
    medianStayMs: number | null;
    medianLifeMs: number | null;
    medianMatchMs: number | null;
    medianTotalBytes: number | null;
  };
  previous: Totals;
  visits: { current: VisitFigures; previous: VisitFigures };
  /** Names asked to be hidden that no account has. */
  unknownNames: string[];
  guests: { stays: number; avgStayMs: number | null };
  accounts: { stays: number; avgStayMs: number | null };
  quick: { matches: number; avgMatchMs: number | null; avgTotalBytes: number | null };
  custom: { matches: number; avgMatchMs: number | null; avgTotalBytes: number | null };
  trend: {
    start: number;
    matches: number;
    avgStayMs: number | null;
    avgMatchMs: number | null;
    avgTotalBytes: number | null;
  }[];
  recent: {
    matchId: string;
    endedAt: number;
    kind: "quick" | "custom";
    durationMs: number;
    stays: number;
    sent: number | null;
    received: number | null;
  }[];
  /** Five-minute pieces of arenas that can be watched, newest first. */
  recordings: { id: string; matchId: string; kind: "quick" | "custom"; startedAt: number; endedAt: number }[];
}

export type StatsErrorKind = "bad_key" | "rate_limited" | "not_configured" | "no_database" | "unreachable" | "server";

export class StatsError extends Error {
  constructor(readonly kind: StatsErrorKind, readonly status?: number) {
    super(kind);
  }
  /** Retrying can't help until the operator changes something. */
  get fatal() {
    return this.kind !== "unreachable" && this.kind !== "server";
  }
}

/** `hide`: usernames whose visits to leave out, comma-separated. */
export async function fetchStats(key: string, period: Period, hide: string, signal: AbortSignal): Promise<StatsSummary> {
  const res = await fetchOperator(`/stats?${new URLSearchParams({ period, ...(hide && { hide }) })}`, key, signal);
  return (await res.json()) as StatsSummary;
}

/** GETs an operator-only path; throws a StatsError unless it worked. */
export async function fetchOperator(path: string, key: string, signal: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(new URL(path, API_URL), {
      headers: { Authorization: `Bearer ${key}` },
      cache: "no-store",
      signal,
    });
  } catch {
    throw new StatsError("unreachable");
  }
  if (res.ok) return res;

  const body = await res.json().catch(() => null);
  const code = body?.code as StatsErrorKind | undefined;
  if (res.status === 401) throw new StatsError("bad_key");
  if (res.status === 429) throw new StatsError("rate_limited");
  if (res.status === 503 && (code === "not_configured" || code === "no_database")) throw new StatsError(code);
  throw new StatsError("server", res.status);
}

export function loadKey(): string | null {
  try {
    return window.localStorage.getItem(KEY_STORAGE);
  } catch {
    return null;
  }
}

export function saveKey(key: string | null) {
  try {
    if (key) window.localStorage.setItem(KEY_STORAGE, key);
    else window.localStorage.removeItem(KEY_STORAGE);
  } catch {
    // Storage blocked: the key lasts until the page is closed.
  }
}

export interface HideSetting {
  on: boolean;
  /** Comma-separated usernames. */
  names: string;
}

export function loadHide(): HideSetting {
  try {
    const saved = JSON.parse(window.localStorage.getItem(HIDE_STORAGE) ?? "null") as HideSetting | null;
    if (saved) return { on: !!saved.on, names: String(saved.names ?? "") };
  } catch {
    // Blocked or unreadable: start afresh.
  }
  return { on: false, names: "" };
}

export function saveHide(hide: HideSetting) {
  try {
    window.localStorage.setItem(HIDE_STORAGE, JSON.stringify(hide));
  } catch {
    // Storage blocked: lasts until the page is closed.
  }
}

// ── Formatting ──────────────────────────────────────────────────────────────

/** "6 min 12 s", "45 s", "1 h 05 min". */
export function formatDuration(ms: number | null): string {
  if (ms === null) return "–";
  const total = Math.round(ms / 1000);
  if (total < 60) return `${total} s`;
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes < 60) return seconds ? `${minutes} min ${seconds} s` : `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${String(minutes % 60).padStart(2, "0")} min`;
}

/** "812 KB", "4.2 MB". */
export function formatBytes(bytes: number | null): string {
  if (bytes === null) return "–";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${unit === 0 || value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function formatAgo(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86_400)} d ago`;
}

/** Plain words for how `now` differs from `before`; says nothing about good or bad. */
export function describeChange(now: number | null, before: number | null, previousLabel: string): string {
  if (now === null) return "";
  if (before === null || before === 0) return `Nothing to compare with in the previous ${previousLabel}.`;
  const percent = Math.round(((now - before) / before) * 100);
  if (percent === 0) return `About the same as the previous ${previousLabel}.`;
  return `${percent > 0 ? "▲ Up" : "▼ Down"} ${Math.abs(percent)}% from the previous ${previousLabel}.`;
}
