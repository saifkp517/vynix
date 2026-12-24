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
  type ReplayEvent,
  type ReplayHeader,
  type ReplayLine,
} from '../../../shared/replay';

interface Vec {
  x: number;
  y: number;
  z: number;
}

/** All that is true in an arena at some moment: a recording can start at any. */
export interface ReplayStart {
  matchId: string;
  kind: 'quick' | 'custom';
  players: { id: string; username: string; position: Vec; cameraDirection?: Vec }[];
  /** What a viewer must have heard to know the rest, 'playerJoined' for each player first. */
  events: [name: ReplayEvent, payload: unknown][];
}

/** An arena that is running, whether it is being recorded right now or not. */
interface Arena {
  load: () => ReplayStart | null;
  nextAt: number;
}

/** A finished recording on disk. */
interface Saved {
  bytes: number;
  matchId: string;
  kind: 'quick' | 'custom';
  startedAt: number;
  endedAt: number;
}

interface Recording {
  id: string;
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
const MAX_RECORDINGS = 3; // further arenas run unrecorded
const CHUNK_MS = 5 * 60_000; // an arena has no end, so it is recorded in pieces
const MAX_RAW_BYTES = 60 * 1024 * 1024; // one piece, before compression
const MAX_UNWRITTEN_BYTES = 1024 * 1024; // the disk can't keep up
const KEEP_MS = 60 * 60_000;
const KEEP_BYTES = 300 * 1024 * 1024; // all replays together
const FLUSH_MS = 2000;
const PRUNE_MS = 60_000;

const EVENTS: ReadonlySet<unknown> = new Set(REPLAY_EVENTS);
const MATCH_ID = /^[0-9a-f-]{36}$/;
// Everything about a recording is in its name and its file's date: nothing else keeps track.
const RECORDING_ID = /^([0-9a-f-]{36})\.(quick|custom)\.(\d{1,15})$/;
const hundredths = (n: number) => Math.round(n * 100) || 0;
const shortNumbers = (_key: string, value: unknown) =>
  typeof value === 'number' ? Math.round(value * 1000) / 1000 : value;

/**
 * Records arenas so they can be watched again from the stats page: the events the
 * room was sent, and everyone's position ten times a second (shared/replay.ts). Each
 * recording covers five minutes and can be played by itself; they are kept for an hour.
 *
 * Memory stays small and constant per arena: lines go through gzip to a file every
 * two seconds. Like StatsService, no method the game calls ever throws, and a
 * recording that gets into trouble is dropped rather than slow the match down. The next
 * one starts afresh. Nothing else may depend on recordings.
 */
@Injectable()
export class ReplaysService {
  private readonly logger = new Logger(ReplaysService.name);
  private readonly dir: string | null;
  // By room number, dropped when the room is removed (numbers are reused).
  private readonly arenas = new Map<string, Arena>();
  private readonly live = new Map<string, Recording>();
  /** By recording id. */
  private readonly saved = new Map<string, Saved>();
  private timer: NodeJS.Timeout | null = null;

  constructor() {
    this.dir = this.openDir();
    if (!this.dir) return;
    // On a timer too: with nobody playing, nothing new comes to push out the old.
    setInterval(() => void this.prune(), PRUNE_MS).unref();
    void this.prune();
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
          const id = file.slice(0, -'.gz'.length);
          const { size, mtimeMs } = statSync(path);
          if (!this.remember(id, size, mtimeMs)) unlinkSync(path); // from when a whole match was one file
        }
      }
      return dir;
    } catch (err) {
      this.logger.error(`Replays are off: ${String(err)}`);
      return null;
    }
  }

  private remember(id: string, bytes: number, endedAt: number): boolean {
    const [, matchId, kind, startedAt] = RECORDING_ID.exec(id) ?? [];
    if (!matchId) return false;
    this.saved.set(id, { bytes, matchId, kind: kind as Saved['kind'], startedAt: Number(startedAt), endedAt });
    return true;
  }

  private file(id: string): string {
    return join(this.dir!, `${id}.gz`);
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

  /** The arena has opened. `load` looks up everything in it, now and for each later recording, inside the try. */
  matchStarted(roomId: string, startedAt: number, load: () => ReplayStart | null): void {
    if (!this.dir) return;
    this.arenas.set(roomId, { load, nextAt: startedAt });
    this.timer ??= setInterval(() => this.tick(), REPLAY_SAMPLE_MS).unref();
    this.begin(roomId, startedAt);
  }

  private begin(roomId: string, startedAt: number): void {
    const arena = this.arenas.get(roomId);
    if (!arena) return;
    arena.nextAt = startedAt + CHUNK_MS;
    try {
      if (this.live.size >= MAX_RECORDINGS) {
        this.logger.warn(`Not recording room ${roomId}: ${MAX_RECORDINGS} arenas are being recorded already`);
        return;
      }
      const start = arena.load();
      if (!start || !MATCH_ID.test(start.matchId)) return;

      const id = `${start.matchId}.${start.kind}.${startedAt}`;
      const gzip = createGzip();
      const recording: Recording = {
        id, startedAt, gzip, lines: [], indexes: new Map(), moved: new Map(), rawBytes: 0, lastFlush: startedAt,
      };
      const part = `${this.file(id)}.part`;
      pipeline(gzip, createWriteStream(part, { mode: 0o600 }))
        .then(() => this.keep(id, part))
        .catch(async (err) => {
          if (this.live.get(roomId) === recording) this.live.delete(roomId);
          this.logger.warn(`Replay ${id} dropped: ${String(err)}`);
          await unlink(part).catch(() => undefined);
        });
      this.live.set(roomId, recording);

      const header: ReplayHeader = { v: REPLAY_VERSION, matchId: start.matchId, kind: start.kind, startedAt };
      recording.lines.push(JSON.stringify(header));
      for (const [name, payload] of start.events) this.line(recording, ['e', 0, name, payload]);
      for (const p of start.players) this.moved(roomId, p, p.position, p.cameraDirection);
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
    this.arenas.delete(roomId);
    if (!this.arenas.size && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.finish(roomId, now);
  }

  private finish(roomId: string, now: number): void {
    const recording = this.live.get(roomId);
    if (!recording) return;
    this.live.delete(roomId);
    try {
      this.positions(recording, now);
      this.line(recording, ['end', now - recording.startedAt]);
      this.flush(recording, now);
      recording.gzip.end();
    } catch (err) {
      this.logger.warn(`Replay: could not finish ${recording.id}: ${String(err)}`);
    }
  }

  /** What can be watched, newest first. */
  list(): { id: string; matchId: string; kind: 'quick' | 'custom'; startedAt: number; endedAt: number }[] {
    return [...this.saved]
      .map(([id, { matchId, kind, startedAt, endedAt }]) => ({ id, matchId, kind, startedAt, endedAt }))
      .sort((a, b) => b.startedAt - a.startedAt);
  }

  /** The gzipped file; null if there is none. */
  open(id: string): ReadStream | null {
    return this.saved.has(id) ? createReadStream(this.file(id)) : null;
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

  private tick(now = Date.now()): void {
    this.sample(now);
    for (const [roomId, arena] of this.arenas) {
      if (now < arena.nextAt) continue;
      this.finish(roomId, now);
      this.begin(roomId, now);
    }
  }

  private sample(now: number): void {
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

  private async keep(id: string, part: string): Promise<void> {
    const path = this.file(id);
    await rename(part, path);
    this.remember(id, statSync(path).size, Date.now());
    await this.prune();
  }

  /** Deletes recordings that are too old, then the oldest until the rest fit. */
  private async prune(now = Date.now()): Promise<void> {
    let total = [...this.saved.values()].reduce((sum, r) => sum + r.bytes, 0);
    for (const [id, { bytes, endedAt }] of [...this.saved].sort((a, b) => a[1].endedAt - b[1].endedAt)) {
      if (total <= KEEP_BYTES && now - endedAt <= KEEP_MS) break;
      this.saved.delete(id);
      total -= bytes;
      await unlink(this.file(id)).catch(() => undefined);
    }
  }
}
