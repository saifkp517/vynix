// Calls to the game server's /accounts endpoints and /leaderboard, plus the saved session token.
import { SERVER_URL as API_URL } from "@/lib/serverUrl";
import type { Leaderboard } from "../../shared/leaderboard";

const TOKEN_KEY = "sessionToken";

export interface Account {
  id: number;
  username: string;
}

// Kept in memory too, so login still works for this visit if storage is blocked.
let token: string | null | undefined;

export function getSessionToken(): string | null {
  if (token === undefined) {
    try {
      token = window.localStorage.getItem(TOKEN_KEY);
    } catch {
      token = null;
    }
  }
  return token;
}

export function setSessionToken(value: string | null) {
  token = value;
  try {
    if (value) window.localStorage.setItem(TOKEN_KEY, value);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage blocked: the in-memory value still applies.
  }
}

export class AccountError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function request<T>(method: "GET" | "POST", path: string, body?: object): Promise<T> {
  const headers: Record<string, string> = {};
  if (body) headers["Content-Type"] = "application/json";
  const session = getSessionToken();
  if (session) headers.Authorization = `Bearer ${session}`;

  let res: Response;
  try {
    res = await fetch(new URL(path, API_URL), {
      method,
      headers,
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new AccountError("Can't reach the server. Try again in a moment.", 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new AccountError(
      res.status < 500 || res.status === 503
        ? data?.message ?? "Something went wrong. Try again."
        : "Something went wrong. Try again.",
      res.status,
    );
  }
  return data as T;
}

type Session = { token: string; account: Account };

export const signup = (username: string, password: string) =>
  request<Session>("POST", "/accounts/signup", { username, password });
export const login = (username: string, password: string) =>
  request<Session>("POST", "/accounts/login", { username, password });
export const logout = () => request<null>("POST", "/accounts/logout");
export const fetchMe = () => request<{ account: Account }>("GET", "/accounts/me");

/** One visit to an arena, or a match from when those had an end. */
export interface VisitRecord {
  id: string;
  kills: number;
  deaths: number;
  assists: number;
  /** Of the best life; an old match's is for all of it. */
  score: number;
  endedAt: number;
}

export interface MyStats {
  /** Over every visit, not only the `recent` ones. */
  totals: { visits: number; kills: number; deaths: number; assists: number; bestLife: number };
  /** Newest first, at most 50. */
  recent: VisitRecord[];
}

export const fetchMyStats = () => request<MyStats>("GET", "/accounts/me/stats");

/** Works for guests too; they just have no place of their own. */
export const fetchLeaderboard = (mode: "ffa" | "teams") => request<Leaderboard>("GET", `/leaderboard?mode=${mode}`);
