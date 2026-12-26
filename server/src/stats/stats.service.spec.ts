import { EventEmitter } from 'node:events';

import { AccountsService } from '../accounts/accounts.service';
import { LivesService, type VisitRow } from '../accounts/lives.service';
import { StatsService, type StatSocket } from './stats.service';

const MIN = 60_000;
const T0 = Date.UTC(2026, 0, 10, 12, 0, 0);

describe('StatsService', () => {
  let accounts: AccountsService;
  let lives: LivesService;
  let stats: StatsService;
  let metas: Record<string, { kind: 'quick' | 'custom'; matchId: string } | null>;
  let engine: EventEmitter;
  const env = process.env.ACCOUNTS_DB;

  beforeEach(() => {
    process.env.ACCOUNTS_DB = ':memory:';
    accounts = new AccountsService();
    metas = {};
    lives = new LivesService(accounts);
    stats = new StatsService(accounts, lives);
    engine = new EventEmitter();
    stats.watch({ engine } as never);
  });
  afterEach(() => {
    accounts.onApplicationShutdown();
    if (env === undefined) delete process.env.ACCOUNTS_DB;
    else process.env.ACCOUNTS_DB = env;
  });

  // A socket whose websocket byte counters the test moves by hand.
  function connect(id: string, accountId?: number) {
    const raw = { bytesWritten: 900, bytesRead: 400 }; // handshake bytes, not counted
    const conn = Object.assign(new EventEmitter(), {
      transport: { name: 'websocket', socket: { _socket: raw }, on: jest.fn() },
    });
    engine.emit('connection', conn);
    return { id, accountId, conn, raw, send: (n: number) => (raw.bytesWritten += n), receive: (n: number) => (raw.bytesRead += n) };
  }

  const startRoom = async (roomId: string, matchId: string, sockets: StatSocket[], at = T0, kind: 'quick' | 'custom' = 'quick') => {
    metas[roomId] = { kind, matchId };
    await stats.matchStarted(roomId, sockets, () => metas[roomId], at);
  };

  const stays = (matchId: string) =>
    accounts.store
      .prepare('SELECT is_account AS isAccount, duration_ms AS ms, bytes_sent AS sent, bytes_received AS received FROM stat_stays WHERE match_id = ? ORDER BY duration_ms')
      .all(matchId);
  const match = (matchId: string) =>
    accounts.store.prepare('SELECT * FROM stat_matches WHERE match_id = ?').get(matchId) as Record<string, number | string>;

  it('measures stays: late joiners, early leavers and rejoining', async () => {
    const a = connect('a', 7);
    const b = connect('b');
    const c = connect('c');
    await startRoom('1234', 'm1', [a, b]);
    stats.playerJoined('1234', c, T0 + 1 * MIN); // late join
    stats.playerLeft('1234', b.id, T0 + 90_000); // early leave
    stats.playerJoined('1234', b, T0 + 2 * MIN); // rejoin: a second stay
    stats.matchEnded('1234', T0 + 5 * MIN);

    expect(stays('m1')).toEqual([
      { isAccount: 0, ms: 90_000, sent: 0, received: 0 }, // b, first stay
      { isAccount: 0, ms: 3 * MIN, sent: 0, received: 0 }, // b, second stay
      { isAccount: 0, ms: 4 * MIN, sent: 0, received: 0 }, // c, joined late
      { isAccount: 1, ms: 5 * MIN, sent: 0, received: 0 }, // a, the whole match
    ]);
    expect(match('m1')).toMatchObject({ kind: 'quick', duration_ms: 5 * MIN, stays: 4 });
  });

  it('reports running matches separately from finished ones', async () => {
    const [a, b, c] = [connect('a'), connect('b', 1), connect('c')];
    expect(stats.summary('24h', T0)!.live).toEqual({ matches: 0, players: 0, longestMs: null });

    await startRoom('1234', 'm1', [a, b]);
    await startRoom('5678', 'm2', [c], T0 + 2 * MIN);
    stats.playerLeft('1234', b.id, T0 + 3 * MIN);
    const during = stats.summary('24h', T0 + 5 * MIN)!;
    expect(during.live).toEqual({ matches: 2, players: 2, longestMs: 5 * MIN });
    expect(during.current.matches).toBe(0);

    stats.matchEnded('1234', T0 + 6 * MIN);
    const after = stats.summary('24h', T0 + 6 * MIN)!;
    expect(after.live).toEqual({ matches: 1, players: 1, longestMs: 4 * MIN });
    expect(after.current.matches).toBe(1);
  });

  it('counts stays as they end, and an arena once it closes', async () => {
    const [a, b] = [connect('a'), connect('b')];
    await startRoom('1234', 'long', [a, b]);
    a.send(500);
    stats.playerLeft('1234', a.id, T0 + 3 * MIN);
    const open = stats.summary('24h', T0 + 60 * MIN)!;
    expect(open.current).toMatchObject({ matches: 0, stays: 1, avgStayMs: 3 * MIN });
    expect(open.recent).toEqual([]);
    // What a crash now would leave behind.
    expect(match('long')).toMatchObject({ duration_ms: 3 * MIN, stays: 1, bytes_sent: 500 });

    b.send(70);
    stats.matchEnded('1234', T0 + 90 * MIN);
    expect(match('long')).toMatchObject({ duration_ms: 90 * MIN, stays: 2, bytes_sent: 570 });
    expect(stats.summary('24h', T0 + 90 * MIN)!.current).toMatchObject({ matches: 1, stays: 2 });
  });

  it('gives the length of lives that ended in the period', () => {
    const life = (n: number, ms: number, howEnded: 'bot' | null) =>
      ({ visitId: 'v', life: n, mode: 'ffa' as const, custom: false, startedAt: T0, endedAt: T0 + ms, score: 0, kills: 0, howEnded });
    lives.save(
      [{ id: 'v', arena: 'm', startedAt: T0, kills: 0, deaths: 0, assists: 0, bestLife: 0, ended: false }],
      [life(1, MIN, 'bot'), life(2, 2 * MIN, 'bot'), life(3, 6 * MIN, 'bot'), life(4, 50 * MIN, null)],
    );
    expect(stats.summary('24h', T0 + 60 * MIN)!.current).toMatchObject({ lives: 3, avgLifeMs: 3 * MIN, medianLifeMs: 2 * MIN });
  });

  describe('visits', () => {
    const visit = (id: string, arena: string, from: number, to: number, more: Partial<VisitRow> = {}) =>
      lives.save([{ id, arena, startedAt: T0 + from, kills: 0, deaths: 0, assists: 0, bestLife: 0, ended: true, ...more }], [], T0 + to);

    it('counts short ones, company, and fights', () => {
      visit('a', 'm1', 0, 10 * MIN, { kills: 4, deaths: 2 });
      visit('b', 'm1', 2 * MIN, 2 * MIN + 59_000, { deaths: 2 }); // with a
      visit('c', 'm1', 10 * MIN, 11 * MIN); // as a leaves; exactly a minute
      visit('d', 'm2', 0, 5 * MIN); // at a's time, elsewhere
      visit('e', 'm2', 20 * MIN, 21 * MIN, { ended: false }); // still playing
      expect(stats.summary('24h', T0 + 30 * MIN)!.visits.current).toEqual({
        visits: 4, short: 1, together: 2, noFight: 2, avgKills: 1, avgDeaths: 1,
      });
      expect(stats.summary('24h', T0 + 30 * MIN)!.visits.previous).toMatchObject({ visits: 0, short: 0, avgKills: null });
    });

    it('leaves out hidden accounts everywhere, but they are company', async () => {
      const [{ account: me }, { account: other }] = [await accounts.signup('Me', 'password1'), await accounts.signup('Other', 'password1')];
      const [a, b, c] = [connect('a', me.id), connect('b'), connect('c', other.id)];
      await startRoom('1', 'both', [a, b, c]);
      visit('b', 'both', 0, 2 * MIN);
      stats.playerLeft('1', 'b', T0 + 2 * MIN);
      visit('c', 'both', 0, 4 * MIN, { accountId: other.id });
      stats.playerLeft('1', 'c', T0 + 4 * MIN);
      visit('a', 'both', 0, 9 * MIN, { accountId: me.id });
      stats.matchEnded('1', T0 + 9 * MIN);
      await startRoom('2', 'mine', [a], T0);
      visit('a2', 'mine', 0, 30 * MIN, { accountId: me.id });
      stats.matchEnded('2', T0 + 30 * MIN);

      const all = stats.summary('24h', T0 + 60 * MIN)!;
      expect(all.current).toMatchObject({ matches: 2, stays: 4 });
      const without = stats.summary('24h', T0 + 60 * MIN, ['me', 'nobody'])!;
      expect(without.unknownNames).toEqual(['nobody']);
      expect(without.current).toMatchObject({ matches: 1, stays: 2, avgStayMs: 3 * MIN, medianStayMs: 3 * MIN });
      expect(without.accounts.stays).toBe(1);
      expect(without.recent).toMatchObject([{ matchId: 'both', stays: 2 }]);
      expect(without.visits.current).toMatchObject({ visits: 2, together: 2 });
    });
  });

  it('does not count waiting-room time, and a waiting room that never starts is not a match', async () => {
    const a = connect('a', 1);
    stats.playerJoined('4321', a, T0); // before the start: no match running
    stats.playerLeft('4321', a.id, T0 + 5 * MIN);
    stats.matchEnded('4321', T0 + 6 * MIN);
    expect(accounts.store.prepare('SELECT COUNT(*) AS n FROM stat_matches').get()).toEqual({ n: 0 });

    const b = connect('b');
    await startRoom('4321', 'm2', [a, b], T0 + 10 * MIN);
    stats.matchEnded('4321', T0 + 12 * MIN);
    expect(match('m2')).toMatchObject({ duration_ms: 2 * MIN, stays: 2 });
  });

  it('keeps a match that ended early because everyone left', async () => {
    const a = connect('a');
    await startRoom('1111', 'early', [a]);
    stats.playerLeft('1111', a.id, T0 + 30_000);
    stats.matchEnded('1111', T0 + 30_000);
    expect(match('early')).toMatchObject({ duration_ms: 30_000, stays: 1 });
  });

  it('ignores ids it does not know, such as bots', async () => {
    const a = connect('a');
    await startRoom('2222', 'bots', [a]);
    stats.playerLeft('2222', 'bot-1', T0 + MIN);
    stats.playerLeft('9999', a.id, T0 + MIN); // a room with no match
    stats.matchEnded('2222', T0 + 2 * MIN);
    expect(match('bots')).toMatchObject({ stays: 1 });
  });

  it('keeps matches apart when a room number is reused', async () => {
    const a = connect('a');
    const b = connect('b');
    await startRoom('5555', 'first', [a]);
    stats.matchEnded('5555', T0 + 2 * MIN);

    await startRoom('5555', 'second', [b], T0 + 3 * MIN);
    stats.playerLeft('5555', a.id, T0 + 4 * MIN); // a late leave from the old room: no effect
    stats.matchEnded('5555', T0 + 8 * MIN);

    expect(stays('first')).toHaveLength(1);
    expect(stays('first')[0]).toMatchObject({ ms: 2 * MIN });
    expect(stays('second')).toHaveLength(1);
    expect(stays('second')[0]).toMatchObject({ ms: 5 * MIN });
  });

  it('counts the bytes between join and leave, not before or after', async () => {
    const a = connect('a', 3);
    a.send(5000); // waiting room traffic
    await startRoom('6666', 'bytes', [a]);
    a.send(1000);
    a.receive(300);
    const b = connect('b');
    b.send(77);
    stats.playerJoined('6666', b, T0 + MIN);
    b.send(200);
    b.receive(50);
    stats.playerLeft('6666', b.id, T0 + 2 * MIN);
    b.send(99999); // after leaving
    a.send(10);
    stats.matchEnded('6666', T0 + 3 * MIN);

    expect(stays('bytes').map((s) => [s.sent, s.received]).sort()).toEqual([[1010, 300], [200, 50]].sort());
    expect(match('bytes')).toMatchObject({ bytes_sent: 1210, bytes_received: 350 });
  });

  it('stores no bandwidth rather than a wrong one when counters are missing', async () => {
    const a = connect('a');
    const blind = { id: 'x', conn: {} }; // no meter was attached
    await startRoom('7777', 'blind', [a, blind]);
    stats.matchEnded('7777', T0 + MIN);
    expect(match('blind')).toMatchObject({ bytes_sent: null, bytes_received: null, stays: 2 });
  });

  describe('summary', () => {
    const NOW = T0 + 48 * 60 * MIN;
    async function play(roomId: string, matchId: string, endedAgoMs: number, lengthMs: number, kind: 'quick' | 'custom', who: { acct: number; guest: number }, bytes: number) {
      const end = NOW - endedAgoMs;
      const sockets = [
        ...Array.from({ length: who.acct }, (_, i) => connect(`${matchId}-a${i}`, 100 + i)),
        ...Array.from({ length: who.guest }, (_, i) => connect(`${matchId}-g${i}`)),
      ];
      await startRoom(roomId, matchId, sockets, end - lengthMs, kind);
      sockets[0].send(bytes);
      sockets[0].receive(bytes / 10);
      stats.matchEnded(roomId, end);
    }

    it('averages, medians, splits and compares with the previous period', async () => {
      // In the last 24 h: a 10 min quick match (1 account + 1 guest), a 4 min room (2 guests).
      await play('1001', 'q1', 2 * 60 * MIN, 10 * MIN, 'quick', { acct: 1, guest: 1 }, 1000);
      await play('1002', 'c1', 60 * MIN, 4 * MIN, 'custom', { acct: 0, guest: 2 }, 3000);
      // 30 h ago: the previous day.
      await play('1003', 'q0', 30 * 60 * MIN, 10 * MIN, 'quick', { acct: 0, guest: 1 }, 500);
      // 3 days ago: in the 7 day period only.
      await play('1004', 'q9', 72 * 60 * MIN, 6 * MIN, 'quick', { acct: 1, guest: 0 }, 2000);

      const day = stats.summary('24h', NOW)!;
      expect(day.current).toMatchObject({
        matches: 2, stays: 4,
        avgMatchMs: 7 * MIN, medianMatchMs: 7 * MIN,
        avgStayMs: 7 * MIN, // (10 + 10 + 4 + 4) / 4
        avgSentBytes: 2000, avgReceivedBytes: 200, avgTotalBytes: 2200,
        measuredMatches: 2,
      });
      expect(day.previous).toMatchObject({ matches: 1, stays: 1, avgStayMs: 10 * MIN, avgMatchMs: 10 * MIN, avgTotalBytes: 550 });
      expect(day.accounts).toEqual({ stays: 1, avgStayMs: 10 * MIN });
      expect(day.guests).toMatchObject({ stays: 3 });
      expect(day.quick).toMatchObject({ matches: 1, avgMatchMs: 10 * MIN });
      expect(day.custom).toMatchObject({ matches: 1, avgMatchMs: 4 * MIN });
      expect(day.trend).toHaveLength(24);
      expect(day.trend.reduce((n, t) => n + t.matches, 0)).toBe(2);
      expect(day.trend[23]).toMatchObject({ matches: 1, avgMatchMs: 4 * MIN }); // ended 1 h ago
      expect(day.trend[22]).toMatchObject({ matches: 1, avgMatchMs: 10 * MIN }); // ended 2 h ago
      expect(day.trend[0]).toMatchObject({ matches: 0, avgMatchMs: null });
      expect(day.recent.map((r) => r.durationMs)).toEqual([4 * MIN, 10 * MIN]); // newest first
      expect(day.recent[0]).toMatchObject({ kind: 'custom' });

      const week = stats.summary('7d', NOW)!;
      expect(week.current.matches).toBe(4);
      expect(week.current.medianMatchMs).toBe(8 * MIN); // 4, 6, 10, 10
      expect(week.trend).toHaveLength(7);
    });

    it('answers with nulls and zeros when there is nothing yet', () => {
      const empty = stats.summary('30d', NOW)!;
      expect(empty.current).toMatchObject({ matches: 0, stays: 0, avgStayMs: null, avgMatchMs: null, avgTotalBytes: null, medianStayMs: null });
      expect(empty.trend).toHaveLength(30);
      expect(empty.recent).toEqual([]);
    });
  });

  describe('when things go wrong', () => {
    it('never throws and does nothing without a database', async () => {
      const failing = { get store(): never { throw new Error('no database'); } } as unknown as AccountsService;
      const off = new StatsService(failing, lives);
      const a = connect('a');
      expect(() => off.matchStarted('1', [a], () => ({ kind: 'quick', matchId: 'x' }))).not.toThrow();
      expect(() => { off.playerJoined('1', a); off.playerLeft('1', a.id); off.matchEnded('1'); }).not.toThrow();
      expect(off.available).toBe(false);
      expect(off.summary('24h')).toBeNull();
    });

    it('survives a failing lookup while a match starts', () => {
      const failing = (): never => { throw new Error('no such room'); };
      expect(() => stats.matchStarted('1', [connect('a')], failing)).not.toThrow();
      expect(() => stats.matchEnded('1')).not.toThrow();
    });

    it('survives a database that fails when saving', async () => {
      const a = connect('a');
      await startRoom('8888', 'doomed', [a]);
      accounts.store.exec('DROP TABLE stat_stays');
      expect(() => stats.matchEnded('8888', T0 + MIN)).not.toThrow();
      expect(accounts.store.prepare('SELECT COUNT(*) AS n FROM stat_matches').get()).toEqual({ n: 0 }); // rolled back
    });
  });
});
