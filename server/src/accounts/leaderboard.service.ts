import { Injectable } from '@nestjs/common';

import { type Leaderboard, LEADERBOARD_SIZE, type LeaderboardEntry } from '../../../shared/leaderboard';
import { LivesService } from './lives.service';

const DAY_MS = 24 * 60 * 60_000;
/** One query serves everyone for this long. */
const CACHE_MS = 30_000;

export type BoardMode = 'ffa' | 'teams';
type Place = LeaderboardEntry & { accountId: number };

/**
 * The best lives of the day (00:00 to 24:00 UTC, by when the life ended), one
 * place per account, for each mode. Read from the saved lives; nothing of its own is stored.
 */
@Injectable()
export class LeaderboardService {
  private readonly boards = new Map<BoardMode, { day: number; readAt: number; today: Place[]; yesterday: Place | null }>();

  constructor(private readonly lives: LivesService) {}

  get(mode: BoardMode, accountId?: number, now = Date.now()): Leaderboard {
    const { day, today, yesterday } = this.board(mode, now);
    const mine = accountId === undefined ? undefined : today.find((p) => p.accountId === accountId);
    return {
      endsAt: day + DAY_MS,
      top: today.slice(0, LEADERBOARD_SIZE).map(shown),
      yesterday: yesterday && shown(yesterday),
      you: accountId === undefined ? null : { today: mine ? shown(mine) : null, allTime: this.lives.allTimeBest(accountId) },
    };
  }

  /** The place a life ending now with this score would get, if it is on the board shown. */
  placeFor(mode: BoardMode, score: number, now = Date.now()): number | null {
    if (score <= 0) return null;
    // Whoever has as many points already was there first.
    const rank = this.board(mode, now).today.filter((p) => p.score >= score).length + 1;
    return rank <= LEADERBOARD_SIZE ? rank : null;
  }

  private board(mode: BoardMode, now: number) {
    const day = Math.floor(now / DAY_MS) * DAY_MS; // midnight UTC
    let board = this.boards.get(mode);
    if (!board || board.day !== day || now - board.readAt >= CACHE_MS) {
      const places = (from: number): Place[] =>
        this.lives.bestLives(mode, from, from + DAY_MS).map((p, i) => ({ ...p, rank: i + 1 }));
      board = { day, readAt: now, today: places(day), yesterday: places(day - DAY_MS)[0] ?? null };
      this.boards.set(mode, board);
    }
    return board;
  }
}

/** Account ids are nobody else's business. */
const shown = ({ rank, name, score, kills }: Place): LeaderboardEntry => ({ rank, name, score, kills });
