import { Injectable, Logger } from '@nestjs/common';
import type { Server } from 'socket.io';
import type { DatabaseSync } from 'node:sqlite';

import { AccountsService } from '../accounts/accounts.service';
import { WireMeter, type EngineConn } from './wire-meter';
import { summarize, type Period } from './stats.queries';

/** A real player's connection. */
export interface StatSocket {
  /** Player.playerId */
  id: string;
  accountId?: number;
  conn: unknown;
}

interface Stay {
  isAccount: boolean;
  startedAt: number;
  meter: WireMeter | undefined;
  sent0: number;
  received0: number;
}

interface FinishedStay {
  isAccount: boolean;
  startedAt: number;
  endedAt: number;
  /** Null when the byte counters were unavailable. */
  sent: number | null;
  received: number | null;
}

interface LiveMatch {
  matchId: string;
  kind: 'quick' | 'custom';
  startedAt: number;
  plannedMs: number;
  timeIsUp: boolean;
  open: Map<string, Stay>;
  done: FinishedStay[];
}

// A room can't make this many stays (players joining and leaving over and over)
// grow without bound in memory; later stays are ignored.
const MAX_STAYS_PER_MATCH = 500;
const KEEP_MS = 180 * 24 * 60 * 60_000;

/**
 * Records how long real players stay in running matches, how long matches last
 * and how many bytes they cost, in the accounts SQLite file. Nothing is written until
 * a match ends, so a server crash loses the matches running at that moment.
 * Stores no names, addresses or player ids, only whether a player had an account.
 *
 * Every method that GameGateway calls swallows its own errors: stats must never
 * break or delay a match, and without a database they do nothing.
 * Definitions are in ARCHITECTURE.md (section 5e).
 */
@Injectable()
export class StatsService {
  private readonly logger = new Logger(StatsService.name);
  private readonly db: DatabaseSync | null;
  private readonly meters = new WeakMap<object, WireMeter>();
  // Per room number, so dropped when the room is removed (numbers are reused).
  private readonly live = new Map<string, LiveMatch>();

  constructor(accounts: AccountsService) {
    this.db = this.open(accounts);
  }

  private open(accounts: AccountsService): DatabaseSync | null {
    try {
      const db = accounts.store;
      db.exec(`
        -- One row per match that started, written when it ends.
        CREATE TABLE IF NOT EXISTS stat_matches (
          match_id       TEXT PRIMARY KEY,
          kind           TEXT NOT NULL,     -- 'quick' or 'custom' (player-made room)
          started_at     INTEGER NOT NULL,
          ended_at       INTEGER NOT NULL,
          duration_ms    INTEGER NOT NULL,  -- actual, start to end
          planned_ms     INTEGER NOT NULL,
          full_time      INTEGER NOT NULL,  -- 1 if the timer ran out
          stays          INTEGER NOT NULL,
          bytes_sent     INTEGER,           -- all real players' stays; NULL if not measurable
          bytes_received INTEGER
        );
        CREATE INDEX IF NOT EXISTS stat_matches_ended ON stat_matches (ended_at);
        -- One row per stay of one real player in a running match.
        CREATE TABLE IF NOT EXISTS stat_stays (
          match_id       TEXT NOT NULL REFERENCES stat_matches(match_id) ON DELETE CASCADE,
          is_account     INTEGER NOT NULL,
          started_at     INTEGER NOT NULL,
          ended_at       INTEGER NOT NULL,
          duration_ms    INTEGER NOT NULL,
          bytes_sent     INTEGER,
          bytes_received INTEGER
        );
        CREATE INDEX IF NOT EXISTS stat_stays_match ON stat_stays (match_id);
      `);
      db.prepare('DELETE FROM stat_matches WHERE ended_at < ?').run(Date.now() - KEEP_MS);
      return db;
    } catch (err) {
      this.logger.error(`Stats are off: ${String(err)}`);
      return null;
    }
  }

  get available(): boolean {
    return !!this.db;
  }

  /** Starts counting every connection's bytes. Call once, when the socket server is ready. */
  watch(server: Server): void {
    try {
      server.engine.on('connection', (conn: unknown) => {
        try {
          this.meters.set(conn as object, new WireMeter(conn as EngineConn));
        } catch (err) {
          this.logger.warn(`Can't count a connection's bytes: ${String(err)}`);
        }
      });
    } catch (err) {
      this.logger.warn(`Can't count bytes: ${String(err)}`);
    }
  }

  /**
   * A match's clock has started: everyone in the room now begins a stay.
   * `getMeta` looks up the room's permanent match id, inside the try.
   */
  matchStarted(
    roomId: string,
    plannedMs: number,
    sockets: StatSocket[],
    getMeta: () => { kind: 'quick' | 'custom'; matchId: string } | null,
    now = Date.now(),
  ): void {
    try {
      if (!this.db) return;
      const meta = getMeta();
      if (!meta) return;
      const match: LiveMatch = {
        matchId: meta.matchId, kind: meta.kind, startedAt: now, plannedMs,
        timeIsUp: false, open: new Map(), done: [],
      };
      this.live.set(roomId, match);
      for (const socket of sockets) this.begin(match, socket, now);
    } catch (err) {
      this.logger.warn(`Stats: could not start match ${roomId}: ${String(err)}`);
    }
  }

  /** A real player joined a room. Counts only if its match is running. */
  playerJoined(roomId: string, socket: StatSocket, now = Date.now()): void {
    try {
      const match = this.live.get(roomId);
      if (match) this.begin(match, socket, now);
    } catch (err) {
      this.logger.warn(`Stats: join not recorded: ${String(err)}`);
    }
  }

  /** The same stay goes on over a new connection: count that one's bytes from here. */
  reconnected(roomId: string, socket: StatSocket): void {
    try {
      const stay = this.live.get(roomId)?.open.get(socket.id);
      if (!stay) return;
      const before = stay.meter?.ok ? stay.meter.read() : null;
      const meter = this.meters.get(socket.conn as object);
      const at = meter?.ok ? meter.read() : null;
      // What the old connection used is carried over in the new one's starting point.
      stay.sent0 = (at?.sent ?? 0) - ((before?.sent ?? 0) - stay.sent0);
      stay.received0 = (at?.received ?? 0) - ((before?.received ?? 0) - stay.received0);
      stay.meter = before ? meter : undefined;
    } catch (err) {
      this.logger.warn(`Stats: reconnect not recorded: ${String(err)}`);
    }
  }

  /** A real player's visit ended. */
  playerLeft(roomId: string, playerId: string, now = Date.now()): void {
    try {
      const match = this.live.get(roomId);
      const stay = match?.open.get(playerId);
      if (!match || !stay) return;
      match.open.delete(playerId);
      this.finish(match, stay, now);
    } catch (err) {
      this.logger.warn(`Stats: leave not recorded: ${String(err)}`);
    }
  }

  /** The match timer ran out (as opposed to everyone leaving). */
  timeIsUp(roomId: string): void {
    const match = this.live.get(roomId);
    if (match) match.timeIsUp = true;
  }

  /** The room was removed, whatever the reason: closes all stays and saves the match. */
  matchEnded(roomId: string, now = Date.now()): void {
    const match = this.live.get(roomId);
    if (!match) return;
    this.live.delete(roomId);
    try {
      for (const stay of match.open.values()) this.finish(match, stay, now);
      match.open.clear();
      this.save(match, now);
    } catch (err) {
      this.logger.error(`Stats: could not save match: ${String(err)}`);
    }
  }

  /** Everything the stats page shows for a period; null if the database is off. */
  summary(period: Period, now = Date.now()) {
    return this.db ? { ...summarize(this.db, period, now), live: this.running(now) } : null;
  }

  /** Matches in progress. Kept apart from the averages, which only cover finished matches. */
  private running(now: number) {
    const matches = [...this.live.values()];
    return {
      matches: matches.length,
      players: matches.reduce((n, m) => n + m.open.size, 0),
      longestMs: matches.length ? Math.max(0, ...matches.map((m) => now - m.startedAt)) : null,
    };
  }

  // Open stays are keyed by player id, which is never stored.
  private begin(match: LiveMatch, socket: StatSocket, now: number): void {
    const id = socket.id;
    if (match.open.has(id) || match.open.size + match.done.length >= MAX_STAYS_PER_MATCH) return;
    const meter = this.meters.get(socket.conn as object);
    const at = meter?.ok ? meter.read() : null;
    match.open.set(id, {
      isAccount: !!socket.accountId, startedAt: now, meter,
      sent0: at?.sent ?? 0, received0: at?.received ?? 0,
    });
  }

  private finish(match: LiveMatch, stay: Stay, now: number): void {
    const at = stay.meter?.ok ? stay.meter.read() : null;
    match.done.push({
      isAccount: stay.isAccount,
      startedAt: stay.startedAt,
      endedAt: Math.max(now, stay.startedAt),
      sent: at && at.sent - stay.sent0,
      received: at && at.received - stay.received0,
    });
  }

  private save(match: LiveMatch, now: number): void {
    const db = this.db;
    if (!db) return;
    const stays = match.done;
    const measured = stays.every((s) => s.sent !== null);
    const sum = (pick: (s: FinishedStay) => number | null) =>
      measured ? stays.reduce((total, s) => total + (pick(s) ?? 0), 0) : null;
    const endedAt = Math.max(now, match.startedAt);

    db.exec('BEGIN');
    try {
      db.prepare(
        `INSERT OR IGNORE INTO stat_matches
           (match_id, kind, started_at, ended_at, duration_ms, planned_ms, full_time, stays, bytes_sent, bytes_received)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        match.matchId, match.kind, match.startedAt, endedAt, endedAt - match.startedAt,
        match.plannedMs, match.timeIsUp ? 1 : 0, stays.length, sum((s) => s.sent), sum((s) => s.received),
      );
      const insert = db.prepare(
        `INSERT INTO stat_stays (match_id, is_account, started_at, ended_at, duration_ms, bytes_sent, bytes_received)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const s of stays) {
        insert.run(match.matchId, s.isAccount ? 1 : 0, s.startedAt, s.endedAt, s.endedAt - s.startedAt, s.sent, s.received);
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}
