import { Injectable, Logger } from '@nestjs/common';
import type { Server } from 'socket.io';
import { createReadStream, createWriteStream, mkdirSync, readdirSync, statSync, unlinkSync, type ReadStream } from 'node:fs';
import { rename, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip, type Gzip } from 'node:zlib';

import {
  REPLAY_EVENTS,
  REPLAY_SAMPLE_MS,
  REPLAY_VERSION,
  type PositionSample,
  type ReplayHeader,
  type ReplayLine,
} from '../../../shared/replay';
import { type Role } from '../../../shared/roles';
import { type Team } from '../../../shared/teams';

interface Vec {
  x: number;
  y: number;
  z: number;
}

/** A player already in the room when the match starts. */
export interface ReplayPlayer {
  id: string;
  username: string;
  position: Vec;
  cameraDirection?: Vec;
  health: number;
  role?: Role;
  team?: Team;
}

export interface ReplayStart {
  matchId: string;
  kind: 'quick' | 'custom';
  players: ReplayPlayer[];
}

interface Recording {
  matchId: string;
  startedAt: number;
  gzip: Gzip;
  /** Lines not yet handed to gzip. */
  lines: string[];
  indexes: Map<string, number>;
  /** Players who moved since the last position line. */
  moved: Map<number, PositionSample>;
  rawBytes: number;
  lastFlush: number;
}

// The VPS has 512 MB of memory, shared with another app (about 77 MB free), and a 10 GB disk.
const MAX_RECORDINGS = 3; // further matches run unrecorded
const MAX_RAW_BYTES = 60 * 1024 * 1024; // one match, before compression
const MAX_UNWRITTEN_BYTES = 1024 * 1024; // the disk can't keep up
const KEEP_MS = 30 * 24 * 60 * 60_000;
const KEEP_BYTES = 300 * 1024 * 1024; // all replays together
const FLUSH_MS = 2000;

const EVENTS: ReadonlySet<unknown> = new Set(REPLAY_EVENTS);
const MATCH_ID = /^[0-9a-f-]{36}$/;
const hundredths = (n: number) => Math.round(n * 100) || 0;
const shortNumbers = (_key: string, value: unknown) =>
  typeof value === 'number' ? Math.round(value * 1000) / 1000 : value;

/**
 * Records each match so it can be watched again from the stats page: the events
 * its room was sent, and everyone's position ten times a second (shared/replay.ts).
 *
 * Memory stays small and constant per match: lines go through gzip to a file every
 * two seconds. Like StatsService, no method the game calls ever throws, and a
 * recording that gets into trouble is dropped rather than slow the match down.
 */
@Injectable()
export class ReplaysService {
  private readonly logger = new Logger(ReplaysService.name);
  private readonly dir: string | null;
  // By room number, dropped when the room is removed (numbers are reused).
  private readonly live = new Map<string, Recording>();
  /** Finished replays on disk, by match id. */
  private readonly saved = new Map<string, { bytes: number; at: number }>();
  private timer: NodeJS.Timeout | null = null;

  constructor() {
    this.dir = this.openDir();
  }

  // Next to the accounts database: deploys leave that folder alone.
  private openDir(): string | null {
    try {
      const db = process.env.ACCOUNTS_DB;
      if (db === ':memory:') return null;
      if (!db && process.env.NODE_ENV === 'production') throw new Error('ACCOUNTS_DB is not set');
      const dir = join(db ? dirname(db) : 'data', 'replays');
      mkdirSync(dir, { recursive: true });
      for (const file of readdirSync(dir)) {
        const path = join(dir, file);
        if (file.endsWith('.part')) {
          unlinkSync(path); // the server stopped mid-match
        } else if (file.endsWith('.gz')) {
          const { size, mtimeMs } = statSync(path);
          this.saved.set(file.slice(0, -'.gz'.length), { bytes: size, at: mtimeMs });
        }
      }
      return dir;
    } catch (err) {
      this.logger.error(`Replays are off: ${String(err)}`);
      return null;
    }
  }

  private file(matchId: string): string {
    return join(this.dir!, `${matchId}.gz`);
  }

  /** Listens in on what every room is sent. Call once, when the socket server is ready. */
  watch(server: Server): void {
    try {
      const adapter = server.of('/').adapter;
      const broadcast = adapter.broadcast.bind(adapter);
      adapter.broadcast = (packet, opts) => {
        // First, so events keep their order; it never throws. Moves go to single
        // players, whose rooms aren't being recorded: they cost one lookup.
        if (this.live.size) {
          for (const room of opts.rooms) {
            const recording = this.live.get(room);
            if (recording) this.event(room, recording, packet.data);
          }
        }
        broadcast(packet, opts);
      };
    } catch (err) {
      this.logger.error(`Can't record events: ${String(err)}`);
    }
  }

  /** The match clock has started. `load` looks up its id and players, inside the try. */
  async matchStarted(roomId: string, startedAt: number, plannedMs: number, load: () => Promise<ReplayStart | null>): Promise<void> {
    try {
      if (!this.dir) return;
      if (this.live.size >= MAX_RECORDINGS) {
        this.logger.warn(`Not recording room ${roomId}: ${MAX_RECORDINGS} matches are being recorded already`);
        return;
      }
      const match = await load();
      if (!match || !MATCH_ID.test(match.matchId)) return;

      const gzip = createGzip();
      const recording: Recording = {
        matchId: match.matchId, startedAt, gzip, lines: [], indexes: new Map(), moved: new Map(), rawBytes: 0, lastFlush: startedAt,
      };
      const part = `${this.file(match.matchId)}.part`;
      pipeline(gzip, createWriteStream(part, { mode: 0o600 }))
        .then(() => this.keep(match.matchId, part))
        .catch(async (err) => {
          if (this.live.get(roomId) === recording) this.live.delete(roomId);
          this.logger.warn(`Replay of ${match.matchId} dropped: ${String(err)}`);
          await unlink(part).catch(() => undefined);
        });
      this.live.set(roomId, recording);

      const header: ReplayHeader = { v: REPLAY_VERSION, matchId: match.matchId, kind: match.kind, startedAt, plannedMs };
      recording.lines.push(JSON.stringify(header));
      for (const p of match.players) {
        this.line(recording, ['e', 0, 'playerJoined', { id: p.id, username: p.username, health: p.health, role: p.role, team: p.team }]);
        this.moved(roomId, p, p.position, p.cameraDirection);
      }
      this.timer ??= setInterval(() => this.sample(), REPLAY_SAMPLE_MS).unref();
    } catch (err) {
      this.logger.warn(`Replay: could not start room ${roomId}: ${String(err)}`);
    }
  }

  /** Someone moved. Called for every move of every player, so it only notes the latest. */
  moved(roomId: string, mover: { id: string; username: string }, position: Vec, aim?: Vec): void {
    const recording = this.live.get(roomId);
    if (!recording) return;
    let index = recording.indexes.get(mover.id);
    if (index === undefined) {
      index = recording.indexes.size;
      recording.indexes.set(mover.id, index);
      this.line(recording, ['i', index, mover.id, mover.username]);
    }
    recording.moved.set(index, [
      index, hundredths(position.x), hundredths(position.y), hundredths(position.z),
      hundredths(aim?.x ?? 0), hundredths(aim?.y ?? 0), hundredths(aim?.z ?? 0),
    ]);
  }

  /** The room was removed, whatever the reason: finishes its file. */
  matchEnded(roomId: string, now = Date.now()): void {
    const recording = this.live.get(roomId);
    if (!recording) return;
    this.live.delete(roomId);
    if (!this.live.size && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    try {
      this.positions(recording, now);
      this.line(recording, ['end', now - recording.startedAt]);
      this.flush(recording, now);
      recording.gzip.end();
    } catch (err) {
      this.logger.warn(`Replay: could not finish ${recording.matchId}: ${String(err)}`);
    }
  }

  has(matchId: string): boolean {
    return this.saved.has(matchId);
  }

  /** The gzipped file; null if there is none. */
  open(matchId: string): ReadStream | null {
    return this.saved.has(matchId) ? createReadStream(this.file(matchId)) : null;
  }

  private event(roomId: string, recording: Recording, data: unknown): void {
    try {
      const [name, payload] = data as [string, unknown];
      if (!EVENTS.has(name)) return;
      this.line(recording, ['e', Date.now() - recording.startedAt, name, payload] as ReplayLine);
    } catch (err) {
      this.drop(roomId, recording, String(err));
    }
  }

  private line(recording: Recording, line: ReplayLine): void {
    recording.lines.push(JSON.stringify(line, shortNumbers));
  }

  private positions(recording: Recording, now: number): void {
    if (!recording.moved.size) return;
    this.line(recording, ['p', now - recording.startedAt, ...recording.moved.values()]);
    recording.moved.clear();
  }

  private sample(now = Date.now()): void {
    for (const [roomId, recording] of this.live) {
      try {
        this.positions(recording, now);
        if (now - recording.lastFlush < FLUSH_MS) continue;
        this.flush(recording, now);
        if (recording.rawBytes > MAX_RAW_BYTES) this.drop(roomId, recording, 'it grew too large');
        else if (recording.gzip.writableLength > MAX_UNWRITTEN_BYTES) this.drop(roomId, recording, 'the disk is too slow');
      } catch (err) {
        this.drop(roomId, recording, String(err));
      }
    }
  }

  private flush(recording: Recording, now: number): void {
    recording.lastFlush = now;
    if (!recording.lines.length) return;
    const text = `${recording.lines.join('\n')}\n`;
    recording.lines = [];
    recording.rawBytes += text.length;
    recording.gzip.write(text);
  }

  // The pipeline's error handler logs it and deletes the partial file.
  private drop(roomId: string, recording: Recording, why: string): void {
    this.live.delete(roomId);
    recording.gzip.destroy(new Error(why));
  }

  private async keep(matchId: string, part: string): Promise<void> {
    const path = this.file(matchId);
    await rename(part, path);
    this.saved.set(matchId, { bytes: statSync(path).size, at: Date.now() });
    await this.prune();
  }

  /** Deletes replays that are too old, then the oldest until the rest fit. */
  private async prune(now = Date.now()): Promise<void> {
    let total = [...this.saved.values()].reduce((sum, r) => sum + r.bytes, 0);
    for (const [matchId, { bytes, at }] of [...this.saved].sort((a, b) => a[1].at - b[1].at)) {
      if (total <= KEEP_BYTES && now - at <= KEEP_MS) break;
      this.saved.delete(matchId);
      total -= bytes;
      await unlink(this.file(matchId)).catch(() => undefined);
    }
  }
}
