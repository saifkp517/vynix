import { Injectable, Logger } from '@nestjs/common';
import type { Server } from 'socket.io';
import type { DatabaseSync } from 'node:sqlite';

import { AccountsService } from '../accounts/accounts.service';
import { LivesService } from '../accounts/lives.service';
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
  open: Map<string, Stay>;
  /** Of the stays that are over. */
  stays: number;
  /** Null once a stay could not be measured. */
  sent: number | null;
  received: number | null;
}

const KEEP_MS = 180 * 24 * 60 * 60_000;

/**
 * Records how long real players stay in arenas, how long arenas last and how many
 * bytes they cost, in the accounts SQLite file. An arena can run for days, so each
 * stay is written as it ends; a server crash loses only the stays going on then.
 * ("Match" in the names here, and in the tables: one arena, from opening to closing.)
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

  constructor(private readonly accounts: AccountsService, private readonly lives: LivesService) {
    this.db = this.open(accounts);
  }

  private open(accounts: AccountsService): DatabaseSync | null {
    try {
      const db = accounts.store;
      db.exec(`
        -- One row per arena, brought up to date whenever a stay in it ends.
        CREATE TABLE IF NOT EXISTS stat_matches (
          match_id       TEXT PRIMARY KEY,
          kind           TEXT NOT NULL,     -- 'quick' or 'custom' (player-made room)
          started_at     INTEGER NOT NULL,
          ended_at       INTEGER NOT NULL,
          duration_ms    INTEGER NOT NULL,  -- actual, start to end
          planned_ms     INTEGER NOT NULL,  -- unused (0) since arenas have no timer
          full_time      INTEGER NOT NULL,  -- likewise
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
        CREATE INDEX IF NOT EXISTS stat_stays_ended ON stat_stays (ended_at);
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
   * Play has begun: everyone in the room now begins a stay.
   * `getMeta` looks up the room's permanent match id, inside the try.
   */
  matchStarted(
    roomId: string,
    sockets: StatSocket[],
    getMeta: () => { kind: 'quick' | 'custom'; matchId: string } | null,
    now = Date.now(),
  ): void {
    try {
      if (!this.db) return;
      const meta = getMeta();
      if (!meta) return;
      const match: LiveMatch = {
        matchId: meta.matchId, kind: meta.kind, startedAt: now,
        open: new Map(), stays: 0, sent: 0, received: 0,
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
      this.save(match, [stay], now);
    } catch (err) {
      this.logger.warn(`Stats: leave not recorded: ${String(err)}`);
    }
  }

  /** The room was removed, whatever the reason: closes all stays and saves the match. */
  matchEnded(roomId: string, now = Date.now()): void {
    const match = this.live.get(roomId);
    if (!match) return;
    this.live.delete(roomId);
    try {
      this.save(match, [...match.open.values()], now);
    } catch (err) {
      this.logger.error(`Stats: could not save match: ${String(err)}`);
    }
  }

  /**
   * Everything the stats page shows for a period; null if the database is off.
   * `hide`: usernames whose visits to leave out, such as the operator's own.
   */
  summary(period: Period, now = Date.now(), hide: string[] = []) {
    if (!this.db) return null;
    const running = [...this.live.values()].map((m) => m.matchId);
    const found = hide.map((name) => ({ name, account: this.accounts.findByUsername(name) }));
    const hidden = found.flatMap(({ account }) => (account ? [account.id] : []));
    const lengths = (from: number, to: number) => this.lives.lengths(from, to, hidden);
    return {
      ...summarize(this.db, period, now, running, lengths, hidden),
      live: this.running(now),
      /** Names to hide that no account has, so a typo doesn't go unnoticed. */
      unknownNames: found.filter(({ account }) => !account).map(({ name }) => name),
    };
  }

  /** Arenas open now. Kept apart from the averages, which only cover closed ones. */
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
    if (match.open.has(id)) return;
    const meter = this.meters.get(socket.conn as object);
    const at = meter?.ok ? meter.read() : null;
    match.open.set(id, {
      isAccount: !!socket.accountId, startedAt: now, meter,
      sent0: at?.sent ?? 0, received0: at?.received ?? 0,
    });
  }

  private finish(stay: Stay, now: number): FinishedStay {
    const at = stay.meter?.ok ? stay.meter.read() : null;
    return {
      isAccount: stay.isAccount,
      startedAt: stay.startedAt,
      endedAt: Math.max(now, stay.startedAt),
      sent: at && at.sent - stay.sent0,
      received: at && at.received - stay.received0,
    };
  }

  /** Writes the stays that end now, and the arena's totals with them. */
  private save(match: LiveMatch, ending: Stay[], now: number): void {
    const db = this.db;
    if (!db) return;
    const stays = ending.map((stay) => this.finish(stay, now));
    for (const { sent, received } of stays) {
      match.stays++;
      match.sent = match.sent === null || sent === null ? null : match.sent + sent;
      match.received = match.received === null || received === null ? null : match.received + received;
    }
    const endedAt = Math.max(now, match.startedAt);

    db.exec('BEGIN');
    try {
      db.prepare(
        `INSERT INTO stat_matches
           (match_id, kind, started_at, ended_at, duration_ms, planned_ms, full_time, stays, bytes_sent, bytes_received)
         VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?)
         ON CONFLICT (match_id) DO UPDATE SET
           ended_at = excluded.ended_at, duration_ms = excluded.duration_ms, stays = excluded.stays,
           bytes_sent = excluded.bytes_sent, bytes_received = excluded.bytes_received`,
      ).run(match.matchId, match.kind, match.startedAt, endedAt, endedAt - match.startedAt, match.stays, match.sent, match.received);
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
