// Calls to the game server's /accounts endpoints, plus the saved session token.
const API_URL = process.env.NEXT_PUBLIC_SOCKET_URL ?? "";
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

async function request<T>(method: "GET" | "POST", path: string, body?: object): Promise<T> {
  const headers: Record<string, string> = {};
  if (body) headers["Content-Type"] = "application/json";
  const session = getSessionToken();
  if (session) headers.Authorization = `Bearer ${session}`;

  let res: Response;
  try {
    res = await fetch(new URL(`/accounts/${path}`, API_URL), {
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
  request<Session>("POST", "signup", { username, password });
export const login = (username: string, password: string) =>
  request<Session>("POST", "login", { username, password });
export const logout = () => request<null>("POST", "logout");
export const fetchMe = () => request<{ account: Account }>("GET", "me");
