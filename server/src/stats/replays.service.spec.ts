import { EventEmitter } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { ReplaysService } from './replays.service';

const ID = '11111111-2222-3333-4444-555555555555';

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

  const start = (room = '1234', matchId = ID) =>
    replays.matchStarted(room, Date.now(), 60_000, async () => ({
      matchId, kind: 'quick', players: [{ id: 'a', username: 'Ann', position: { x: 1, y: 2, z: 3 }, health: 100 }],
    }));
  const saved = async (matchId = ID) => {
    for (let i = 0; i < 100 && !replays.has(matchId); i++) await new Promise((r) => setTimeout(r, 10));
    const text = gunzipSync(readFileSync(join(root, 'replays', `${matchId}.gz`))).toString();
    return text.trim().split('\n').map((l) => JSON.parse(l) as unknown);
  };

  it('writes the players, their moves and the room events, and still sends the events', async () => {
    await start();
    replays.moved('1234', { id: 'b', username: 'Bob' }, { x: 1.239, y: 0, z: -5 }, { x: 0, y: 0, z: 1 });
    send('1234', 'playerDead', { victimSocketId: 'a', at: 1.23456 });
    send('1234', 'radar', []); // not kept
    send('9999', 'playerDead', {}); // another room
    replays.matchEnded('1234');
    const lines = await saved();

    expect(lines[0]).toMatchObject({ v: 1, matchId: ID, kind: 'quick', plannedMs: 60_000 });
    expect(lines).toContainEqual(['i', 0, 'a', 'Ann']);
    expect(lines).toContainEqual(['i', 1, 'b', 'Bob']);
    expect(lines).toContainEqual(['e', expect.any(Number), 'playerDead', { victimSocketId: 'a', at: 1.235 }]);
    expect(lines).toContainEqual(['p', expect.any(Number), [0, 100, 200, 300, 0, 0, 0], [1, 124, 0, -500, 0, 0, 100]]);
    expect(lines.at(-1)).toEqual(['end', expect.any(Number)]);
    expect(lines.filter((l) => Array.isArray(l) && l[0] === 'e')).toHaveLength(2);
    expect(sent).toHaveLength(3);
    expect(replays.open('../accounts')).toBeNull();
  });

  it('finds replays again after a restart and clears half-written ones', async () => {
    await start();
    replays.matchEnded('1234');
    await saved();
    writeFileSync(join(root, 'replays', 'x.gz.part'), 'half');
    expect(new ReplaysService().has(ID)).toBe(true);
    expect(readdirSync(join(root, 'replays'))).toEqual([`${ID}.gz`]);
  });

  it('never throws into the game when the match cannot be looked up', async () => {
    await expect(replays.matchStarted('1', 0, 1, () => Promise.reject(new Error('redis')))).resolves.toBeUndefined();
    expect(() => { replays.moved('1', { id: 'a', username: '' }, { x: 0, y: 0, z: 0 }); replays.matchEnded('1'); }).not.toThrow();
  });
});
