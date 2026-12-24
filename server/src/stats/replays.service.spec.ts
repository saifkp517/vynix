import { EventEmitter } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { ReplaysService } from './replays.service';

const ID = '11111111-2222-3333-4444-555555555555';
const MINUTE = 60_000;

describe('ReplaysService', () => {
  const env = process.env.ACCOUNTS_DB;
  let root: string;
  let replays: ReplaysService;
  let sent: unknown[];
  let send: (room: string, ...data: unknown[]) => void;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'replays-'));
    process.env.ACCOUNTS_DB = join(root, 'accounts.sqlite');
    replays = new ReplaysService();
    sent = [];
    const adapter = Object.assign(new EventEmitter(), { broadcast: (p: { data: unknown }) => void sent.push(p.data) });
    replays.watch({ of: () => ({ adapter }) } as never);
    send = (room, ...data) => (adapter.broadcast as (p: unknown, o: unknown) => void)({ data }, { rooms: new Set([room]) });
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    if (env === undefined) delete process.env.ACCOUNTS_DB;
    else process.env.ACCOUNTS_DB = env;
  });

  const tick = (now: number) => (replays as unknown as { tick: (now: number) => void }).tick(now);
  const files = () => readdirSync(join(root, 'replays')).sort();
  const start = (room = '1234', matchId = ID, at = Date.now()) =>
    replays.matchStarted(room, at, () => ({
      matchId, kind: 'quick',
      players: [{ id: 'a', username: 'Ann', position: { x: 1, y: 2, z: 3 } }],
      events: [['playerJoined', { id: 'a', username: 'Ann', health: 100 }]],
    }));
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
    expect(ok()).toBe(true);
  };
  /** The lines of the `n`th recording, once `n + 1` are saved. */
  const saved = async (n = 0) => {
    await until(() => replays.list().length > n);
    const text = gunzipSync(readFileSync(join(root, 'replays', `${replays.list().reverse()[n].id}.gz`))).toString();
    return text.trim().split('\n').map((l) => JSON.parse(l) as any);
  };

  it('writes the players, their moves and the room events, and still sends the events', async () => {
    start();
    replays.moved('1234', { id: 'b', username: 'Bob' }, { x: 1.239, y: 0, z: -5 }, { x: 0, y: 0, z: 1 });
    send('1234', 'playerDead', { victimId: 'a', at: 1.23456 });
    send('1234', 'radar', []); // not kept
    send('9999', 'playerDead', {}); // another room
    replays.matchEnded('1234');
    const lines = await saved();

    expect(lines[0]).toMatchObject({ v: 3, matchId: ID, kind: 'quick' });
    expect(lines).toContainEqual(['i', 0, 'a', 'Ann']);
    expect(lines).toContainEqual(['i', 1, 'b', 'Bob']);
    expect(lines).toContainEqual(['e', expect.any(Number), 'playerDead', { victimId: 'a', at: 1.235 }]);
    expect(lines).toContainEqual(['p', expect.any(Number), [0, 100, 200, 300, 0, 0, 0], [1, 124, 0, -500, 0, 0, 100]]);
    expect(lines.at(-1)).toEqual(['end', expect.any(Number)]);
    expect(lines.filter((l) => Array.isArray(l) && l[0] === 'e')).toHaveLength(2);
    expect(sent).toHaveLength(3);
    expect(replays.open('../accounts')).toBeNull();
  });

  it('finds replays again after a restart and clears half-written ones', async () => {
    start();
    replays.matchEnded('1234');
    await saved();
    const before = replays.list();
    writeFileSync(join(root, 'replays', 'x.gz.part'), 'half');
    const [found] = new ReplaysService().list();
    expect(found).toEqual({ ...before[0], endedAt: expect.any(Number) });
    expect(files()).toEqual([`${found.id}.gz`]);
  });

  it('records an arena in five-minute pieces that each stand alone', async () => {
    const t0 = Date.now();
    start('1234', ID, t0);
    tick(t0 + 4 * MINUTE);
    expect(replays.list()).toEqual([]);
    tick(t0 + 5 * MINUTE);
    send('1234', 'playerDead', { victimId: 'a' });
    tick(t0 + 10 * MINUTE);
    replays.matchEnded('1234', t0 + 11 * MINUTE);

    const second = await saved(1);
    await saved(2);
    expect(replays.list().map((r) => r.startedAt - t0)).toEqual([10 * MINUTE, 5 * MINUTE, 0]);
    expect(second[0]).toMatchObject({ matchId: ID, startedAt: t0 + 5 * MINUTE });
    expect(second).toContainEqual(['e', 0, 'playerJoined', { id: 'a', username: 'Ann', health: 100 }]);
    expect(second).toContainEqual(['p', expect.any(Number), [0, 100, 200, 300, 0, 0, 0]]);
    expect(second.some((l) => l[2] === 'playerDead')).toBe(true);
    expect(second.at(-1)).toEqual(['end', 5 * MINUTE]);
  });

  it('starts afresh with the next piece after one was dropped', async () => {
    const t0 = Date.now();
    start('1234', ID, t0);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    send('1234', 'playerDead', circular); // can't be written
    await until(() => files().length === 0);
    tick(t0 + 5 * MINUTE);
    replays.matchEnded('1234', t0 + 6 * MINUTE);
    await saved();
    expect(replays.list().map((r) => r.startedAt)).toEqual([t0 + 5 * MINUTE]);
  });

  it('records three arenas at a time, and another one later when there is room', async () => {
    const t0 = Date.now();
    for (const n of [1, 2, 3, 4]) start(String(n), `${n}${ID.slice(1)}`, t0);
    replays.matchEnded('1', t0 + MINUTE);
    tick(t0 + 5 * MINUTE);
    for (const n of [2, 3, 4]) replays.matchEnded(String(n), t0 + 6 * MINUTE);
    await saved(5);
    const fourth = replays.list().filter((r) => r.matchId.startsWith('4'));
    expect(fourth.map((r) => r.startedAt)).toEqual([t0 + 5 * MINUTE]);
  });

  it('keeps recordings for an hour, also when nothing new is recorded or the server restarts', async () => {
    start();
    replays.matchEnded('1234');
    await saved();
    const [{ id }] = replays.list();
    const prune = (now: number) => (replays as unknown as { prune: (now: number) => Promise<void> }).prune(now);
    await prune(Date.now() + 59 * MINUTE);
    expect(files()).toHaveLength(1);

    const old = (Date.now() - 61 * MINUTE) / 1000;
    utimesSync(join(root, 'replays', `${id}.gz`), old, old);
    new ReplaysService();
    await until(() => files().length === 0);

    start();
    replays.matchEnded('1234');
    await until(() => files().some((f) => f.endsWith('.gz')));
    await prune(Date.now() + 61 * MINUTE);
    expect(files()).toEqual([]);
    expect(replays.list()).toEqual([]);
  });

  it('deletes the replays from when a whole match was one file', () => {
    writeFileSync(join(root, 'replays', `${ID}.gz`), 'old');
    new ReplaysService();
    expect(files()).toEqual([]);
  });

  it('never throws into the game when the match cannot be looked up', () => {
    expect(() => replays.matchStarted('1', 0, () => { throw new Error('no such room'); })).not.toThrow();
    expect(() => { replays.moved('1', { id: 'a', username: '' }, { x: 0, y: 0, z: 0 }); replays.matchEnded('1'); }).not.toThrow();
  });
});
