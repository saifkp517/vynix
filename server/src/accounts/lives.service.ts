import { Injectable, Logger } from '@nestjs/common';
import type { DatabaseSync } from 'node:sqlite';

import { AccountsService } from './accounts.service';

/** Why a life ended. Missing in the table while it goes on. */
export type LifeEnd = 'player' | 'bot' | 'left' | 'timed out' | 'server stopped';

/** One stay in an arena, as it stands. */
export interface VisitRow {
  /** Player.playerId */
  id: string;
  accountId?: number;
  /** RoomMeta.matchId, not the room number: numbers are reused. */
  arena: string;
  startedAt: number;
  kills: number;
  deaths: number;
  assists: number;
  bestLife: number;
  ended: boolean;
}

export interface LifeRow {
  visitId: string;
  /** Player.life: the how-manieth of the visit. */
  life: number;
  mode: 'ffa' | 'teams';
  /** In a player-made room. */
  custom: boolean;
  startedAt: number;
  endedAt: number;
  score: number;
  kills: number;
  howEnded: LifeEnd | null;
}

const DAY_MS = 24 * 60 * 60_000;
/** Guests' rows have nobody to show them to; they only feed the operator's figures. */
const GUEST_ROWS_KEPT_MS = 90 * DAY_MS;

/**
 * Every real player's visits and lives, in the accounts SQLite file. Running ones
 * are written over every few seconds, so a crash loses little; whatever a crash
 * left running is closed on the next start.
 *
 * Holds no names: an account's is looked up, a guest's is not kept.
 */
@Injectable()
export class LivesService {
  private readonly logger = new Logger(LivesService.name);
  private readonly db: DatabaseSync | null;

  constructor(accounts: AccountsService) {
    this.db = this.open(accounts);
    if (this.db) setInterval(() => this.deleteOldGuests(), DAY_MS).unref();
  }

  private open(accounts: AccountsService): DatabaseSync | null {
    try {
      const db = accounts.store;
      db.exec(`
        CREATE TABLE IF NOT EXISTS visits (
          id         TEXT PRIMARY KEY,
          account_id INTEGER REFERENCES accounts(id) ON DELETE CASCADE, -- NULL for guests
          arena      TEXT NOT NULL,
          started_at INTEGER NOT NULL,
          ended_at   INTEGER NOT NULL,  -- last saved, while running
          running    INTEGER NOT NULL,
          kills      INTEGER NOT NULL,
          deaths     INTEGER NOT NULL,
          assists    INTEGER NOT NULL,
          best_life  INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS visits_account ON visits (account_id, ended_at);
        CREATE INDEX IF NOT EXISTS visits_ended ON visits (ended_at);
        CREATE INDEX IF NOT EXISTS visits_arena ON visits (arena);
        CREATE TABLE IF NOT EXISTS lives (
          id         TEXT PRIMARY KEY,
          visit_id   TEXT NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
          mode       TEXT NOT NULL,     -- 'ffa' or 'teams'
          custom     INTEGER NOT NULL,  -- 1 in a player-made room
          started_at INTEGER NOT NULL,
          ended_at   INTEGER NOT NULL,  -- last saved, while running
          score      INTEGER NOT NULL,
          kills      INTEGER NOT NULL,
          how_ended  TEXT               -- see LifeEnd; NULL while running
        );
        CREATE INDEX IF NOT EXISTS lives_ended ON lives (ended_at, score);
        CREATE INDEX IF NOT EXISTS lives_visit ON lives (visit_id);
        UPDATE lives SET how_ended = 'server stopped' WHERE how_ended IS NULL;
        UPDATE visits SET running = 0 WHERE running = 1;
      `);
      this.deleteOldGuests(db);
      return db;
    } catch (err) {
      this.logger.error(`Lives are not saved: ${String(err)}`);
      return null;
    }
  }

  private deleteOldGuests(db = this.db, now = Date.now()): void {
    try {
      db?.prepare('DELETE FROM visits WHERE account_id IS NULL AND ended_at < ?').run(now - GUEST_ROWS_KEPT_MS);
    } catch (err) {
      this.logger.error(`Could not delete old visits: ${String(err)}`);
    }
  }

  /**
   * Saves visits and lives over what was saved of them before, all or none.
   * Never throws: a database problem must not reach the game.
   */
  save(visits: VisitRow[], lives: LifeRow[], now = Date.now()): void {
    if (!this.db || !visits.length) return;
    try {
      const visit = this.db.prepare(
        `INSERT INTO visits (id, account_id, arena, started_at, ended_at, running, kills, deaths, assists, best_life)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           ended_at = excluded.ended_at, running = excluded.running, kills = excluded.kills,
           deaths = excluded.deaths, assists = excluded.assists, best_life = excluded.best_life`,
      );
      const life = this.db.prepare(
        `INSERT INTO lives (id, visit_id, mode, custom, started_at, ended_at, score, kills, how_ended)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           ended_at = excluded.ended_at, score = excluded.score, kills = excluded.kills, how_ended = excluded.how_ended
         WHERE how_ended IS NULL`,
      );
      this.db.exec('BEGIN');
      try {
        for (const v of visits) {
          visit.run(v.id, v.accountId ?? null, v.arena, v.startedAt, now, v.ended ? 0 : 1, v.kills, v.deaths, v.assists, v.bestLife);
        }
        for (const l of lives) {
          life.run(
            `${l.visitId}:${l.life}`, l.visitId, l.mode, l.custom ? 1 : 0, l.startedAt, l.endedAt, l.score, l.kills, l.howEnded,
          );
        }
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    } catch (err) {
      this.logger.error(`Could not save lives: ${String(err)}`);
    }
  }

  /** How long the lives that ended from `from` up to `to` lasted, guests' included, those of `hidden` accounts not. */
  lengths(from: number, to: number, hidden: number[] = []): { lives: number; avgLifeMs: number | null; medianLifeMs: number | null } {
    const ms = this.db
      ? (this.db
          .prepare(
            `SELECT ended_at - started_at AS ms FROM lives
             WHERE ended_at >= ? AND ended_at < ? AND how_ended IS NOT NULL
               AND visit_id NOT IN (SELECT id FROM visits WHERE account_id IN (SELECT value FROM json_each(?))) ORDER BY ms`,
          )
          .all(from, to, JSON.stringify(hidden)) as { ms: number }[]).map((r) => r.ms)
      : [];
    if (!ms.length) return { lives: 0, avgLifeMs: null, medianLifeMs: null };
    const half = (ms.length - 1) / 2;
    return {
      lives: ms.length,
      avgLifeMs: ms.reduce((a, b) => a + b, 0) / ms.length,
      medianLifeMs: (ms[Math.floor(half)] + ms[Math.ceil(half)]) / 2,
    };
  }

  /**
   * The best life of every account that scored in a public arena and died, or
   * left, from `from` up to `to`. Best first; of equals, whoever got there first.
   */
  bestLives(mode: LifeRow['mode'], from: number, to: number): { accountId: number; name: string; score: number; kills: number }[] {
    try {
      return (this.db
        ?.prepare(
          `SELECT account_id AS accountId, username AS name, score, kills FROM (
             SELECT visits.account_id, lives.score, lives.kills, lives.ended_at,
                    ROW_NUMBER() OVER (PARTITION BY visits.account_id ORDER BY lives.score DESC, lives.ended_at) AS nth
             FROM lives JOIN visits ON visits.id = lives.visit_id
             WHERE lives.ended_at >= ? AND lives.ended_at < ? AND lives.score > 0 AND lives.mode = ?
               AND NOT lives.custom AND lives.how_ended IS NOT NULL AND visits.account_id IS NOT NULL
           ) JOIN accounts ON accounts.id = account_id
           WHERE nth = 1 ORDER BY score DESC, ended_at`,
        )
        .all(from, to, mode) ?? []) as { accountId: number; name: string; score: number; kills: number }[];
    } catch (err) {
      this.logger.error(`Could not read the best lives: ${String(err)}`);
      return [];
    }
  }

  /** An account's best life ever in public arenas, whatever the mode. */
  allTimeBest(accountId: number): number {
    try {
      const row = this.db
        ?.prepare(
          `SELECT MAX(lives.score) AS best FROM visits JOIN lives ON lives.visit_id = visits.id
           WHERE visits.account_id = ? AND NOT lives.custom AND lives.how_ended IS NOT NULL`,
        )
        .get(accountId) as { best: number | null } | undefined;
      return row?.best ?? 0;
    } catch (err) {
      this.logger.error(`Could not read a best life: ${String(err)}`);
      return 0;
    }
  }

  /**
   * The kills of each of an account's latest lives in public arenas, newest first.
   * Lives that they left before killing or being killed say nothing and are left out.
   */
  latestKills(accountId: number, limit: number): number[] {
    try {
      const rows = (this.db
        ?.prepare(
          `SELECT lives.kills FROM visits JOIN lives ON lives.visit_id = visits.id
           WHERE visits.account_id = ? AND NOT lives.custom
             AND (lives.how_ended IN ('player', 'bot') OR (lives.how_ended IS NOT NULL AND lives.kills > 0))
           ORDER BY lives.ended_at DESC LIMIT ?`,
        )
        .all(accountId, limit) ?? []) as { kills: number }[];
      return rows.map((row) => row.kills);
    } catch (err) {
      this.logger.error(`Could not read the latest lives: ${String(err)}`);
      return [];
    }
  }
}
