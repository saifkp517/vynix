// The daily leaderboard: the best lives of the day in public arenas. The server
// makes it (server/src/accounts/leaderboard.service.ts), the lobby shows it.
//
// Self-contained (no imports), like shared/levels.ts.

/** Places shown. */
export const LEADERBOARD_SIZE = 20;

export interface LeaderboardEntry {
  /** From 1; nobody shares a place. */
  rank: number;
  name: string;
  /** Of their best life that day. */
  score: number;
  kills: number;
}

/** GET /leaderboard?mode= */
export interface Leaderboard {
  /** When the day ends and the board starts over, in ms. */
  endsAt: number;
  top: LeaderboardEntry[];
  /** The first place of the day before; null if nobody took it. */
  yesterday: LeaderboardEntry | null;
  /** Only for logged-in callers. */
  you: {
    /** Null without a score today. */
    today: LeaderboardEntry | null;
    /** Best life ever in public arenas, in any mode. 0 before the first. */
    allTime: number;
  } | null;
}
