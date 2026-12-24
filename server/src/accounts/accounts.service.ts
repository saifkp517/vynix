import {
  ConflictException,
  Injectable,
  Logger,
  OnApplicationShutdown,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface Account {
  id: number;
  username: string;
}

export interface MatchResult {
  /** RoomMeta.matchId, not the room number: numbers are reused. */
  matchId: string;
  playerId: string;
  accountId: number;
  kills: number;
  deaths: number;
  assists: number;
  score: number;
  /** False if the player left, or the server restarted, before time ran out. */
  finished: boolean;
}

const SESSION_MS = 30 * 24 * 60 * 60_000;

// 16 MB per hash. Hashes run one at a time (see `hash`), because the VPS caps
// the whole game server at 220 MB.
const SCRYPT = { N: 16384, r: 8, p: 5, maxmem: 64 * 1024 * 1024 };
const KEY_LENGTH = 32;
const MAX_QUEUED_HASHES = 20;

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

/**
 * Permanent accounts, login sessions and match results, in one SQLite file. Match state stays
 * in memory; the only link is `accountId` on a player's record.
 */
@Injectable()
export class AccountsService implements OnApplicationShutdown {
  private readonly logger = new Logger(AccountsService.name);
  private readonly db: DatabaseSync | null;
  private hashQueue: Promise<unknown> = Promise.resolve();
  private queuedHashes = 0;

  constructor() {
    this.db = this.open();
  }

  // If the file can't be opened the game still runs, for guests only.
  private open(): DatabaseSync | null {
    try {
      let path = process.env.ACCOUNTS_DB;
      if (!path) {
        // The default sits inside the release folder, which deploys delete.
        if (process.env.NODE_ENV === 'production') {
          throw new Error('ACCOUNTS_DB is not set');
        }
        path = 'data/accounts.sqlite';
      }
      if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });

      const db = new DatabaseSync(path);
      db.exec(`
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS accounts (
          id            INTEGER PRIMARY KEY AUTOINCREMENT,
          username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
          password_hash TEXT NOT NULL,
          created_at    INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY,
          account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          expires_at INTEGER NOT NULL
        );
        -- One row per stay in a match: someone who leaves and rejoins the same
        -- room gets two, so count matches with COUNT(DISTINCT match_id).
        CREATE TABLE IF NOT EXISTS match_results (
          match_id   TEXT NOT NULL,
          socket_id  TEXT NOT NULL,
          account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          kills      INTEGER NOT NULL,
          deaths     INTEGER NOT NULL,
          assists    INTEGER NOT NULL,
          score      INTEGER NOT NULL,
          finished   INTEGER NOT NULL,
          ended_at   INTEGER NOT NULL,
          PRIMARY KEY (match_id, socket_id)
        );
        CREATE INDEX IF NOT EXISTS match_results_account
          ON match_results (account_id, ended_at);
        CREATE TABLE IF NOT EXISTS friendships (
          requester_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          addressee_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          accepted     INTEGER NOT NULL,
          created_at   INTEGER NOT NULL,
          PRIMARY KEY (requester_id, addressee_id)
        );
        CREATE INDEX IF NOT EXISTS friendships_addressee ON friendships (addressee_id);
      `);
      return db;
    } catch (err) {
      this.logger.error(`Accounts are off: ${String(err)}`);
      return null;
    }
  }

  // Not onModuleDestroy: the gateway still saves the running matches after that.
  onApplicationShutdown() {
    this.db?.close();
  }

  /** The open database, shared with FriendsService. Throws a 503 if accounts are off. */
  get store(): DatabaseSync {
    if (!this.db) {
      throw new ServiceUnavailableException('Accounts are unavailable right now.');
    }
    return this.db;
  }

  async signup(username: string, password: string) {
    if (this.isRegistered(username)) this.throwTaken();
    const salt = randomBytes(16);
    const key = await this.hash(password, salt);

    // OR IGNORE: someone else may have taken the name while we were hashing.
    const result = this.store
      .prepare(
        'INSERT OR IGNORE INTO accounts (username, password_hash, created_at) VALUES (?, ?, ?)',
      )
      .run(username, `${salt.toString('hex')}:${key.toString('hex')}`, Date.now());
    if (!result.changes) this.throwTaken();

    return this.startSession({ id: Number(result.lastInsertRowid), username });
  }

  async login(username: string, password: string) {
    const row = this.store
      .prepare('SELECT id, username, password_hash FROM accounts WHERE username = ?')
      .get(username) as
      | { id: number; username: string; password_hash: string }
      | undefined;

    if (row) {
      const [salt, expected] = row.password_hash
        .split(':')
        .map((part) => Buffer.from(part, 'hex'));
      if (timingSafeEqual(await this.hash(password, salt), expected)) {
        return this.startSession({ id: row.id, username: row.username });
      }
    }
    throw new UnauthorizedException('Wrong username or password.');
  }

  logout(token: string): void {
    this.store
      .prepare('DELETE FROM sessions WHERE token_hash = ?')
      .run(hashToken(token));
  }

  /** The account a session token belongs to; null if unknown or expired. */
  accountFor(token: unknown): Account | null {
    if (!this.db || typeof token !== 'string' || !token) return null;
    const row = this.db
      .prepare(
        `SELECT a.id, a.username FROM sessions s JOIN accounts a ON a.id = s.account_id
         WHERE s.token_hash = ? AND s.expires_at > ?`,
      )
      .get(hashToken(token), Date.now()) as Account | undefined;
    return row ? { id: row.id, username: row.username } : null;
  }

  findByUsername(username: string): Account | null {
    if (!this.db) return null;
    const row = this.db
      .prepare('SELECT id, username FROM accounts WHERE username = ?')
      .get(username.normalize('NFKC').trim()) as Account | undefined;
    return row ? { id: row.id, username: row.username } : null;
  }

  isRegistered(username: string): boolean {
    return !!this.findByUsername(username);
  }

  /**
   * Saves players' results, all or none. Running matches are saved this way every
   * few seconds, each time over the last, until a finished one: everyone
   * disconnects right after game over, which must not change it again.
   * Never throws, so a database problem can't stop a match from ending.
   */
  saveMatchResults(results: MatchResult[]): void {
    if (!this.db || !results.length) return;
    try {
      const save = this.db.prepare(
        `INSERT INTO match_results
           (match_id, socket_id, account_id, kills, deaths, assists, score, finished, ended_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (match_id, socket_id) DO UPDATE SET
           kills = excluded.kills, deaths = excluded.deaths, assists = excluded.assists,
           score = excluded.score, finished = excluded.finished, ended_at = excluded.ended_at
         WHERE finished = 0`,
      );
      this.db.exec('BEGIN');
      try {
        for (const r of results) {
          save.run(
            r.matchId, r.playerId, r.accountId, r.kills, r.deaths, r.assists, r.score,
            r.finished ? 1 : 0, Date.now(),
          );
        }
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
    } catch (err) {
      this.logger.error(`Could not save match results: ${String(err)}`);
    }
  }

  /**
   * An account's matches, newest first. One that was left and rejoined has
   * several rows (see the table), added up here into one.
   */
  matchResultsFor(accountId: number, limit = 50) {
    return this.store
      .prepare(
        `SELECT match_id AS matchId, SUM(kills) AS kills, SUM(deaths) AS deaths,
                SUM(assists) AS assists, SUM(score) AS score,
                MAX(finished) AS finished, MAX(ended_at) AS endedAt
         FROM match_results WHERE account_id = ?
         GROUP BY match_id ORDER BY endedAt DESC LIMIT ?`,
      )
      .all(accountId, limit);
  }

  /** Totals over every match an account has played, however many are listed. */
  matchTotalsFor(accountId: number) {
    return this.store
      .prepare(
        `SELECT COUNT(*) AS matches,
                COALESCE(SUM(kills), 0) AS kills, COALESCE(SUM(deaths), 0) AS deaths,
                COALESCE(SUM(assists), 0) AS assists, COALESCE(MAX(score), 0) AS bestScore
         FROM (SELECT SUM(kills) AS kills, SUM(deaths) AS deaths,
                      SUM(assists) AS assists, SUM(score) AS score
               FROM match_results WHERE account_id = ? GROUP BY match_id)`,
      )
      .get(accountId);
  }

  private startSession(account: Account) {
    const now = Date.now();
    const token = randomBytes(32).toString('base64url');
    this.store.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
    this.store
      .prepare('INSERT INTO sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)')
      .run(hashToken(token), account.id, now + SESSION_MS);
    return { token, account };
  }

  private throwTaken(): never {
    throw new ConflictException('That username is taken.');
  }

  private hash(password: string, salt: Buffer): Promise<Buffer> {
    if (this.queuedHashes >= MAX_QUEUED_HASHES) {
      throw new ServiceUnavailableException('Too busy right now. Try again in a moment.');
    }
    this.queuedHashes++;
    const run = this.hashQueue.then(
      () =>
        new Promise<Buffer>((resolve, reject) =>
          scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, SCRYPT, (err, key) =>
            err ? reject(err) : resolve(key),
          ),
        ),
    );
    this.hashQueue = run
      .catch(() => undefined)
      .finally(() => this.queuedHashes--);
    return run;
  }
}
