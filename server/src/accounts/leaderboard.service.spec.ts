import { AccountsService } from './accounts.service';
import { LeaderboardController } from './leaderboard.controller';
import { LeaderboardService } from './leaderboard.service';
import { type LifeRow, LivesService } from './lives.service';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MIDNIGHT = Date.UTC(2026, 11, 20);

describe('the daily leaderboard', () => {
  const env = process.env.ACCOUNTS_DB;
  let accounts: AccountsService;
  let lives: LivesService;
  let boards: LeaderboardService;
  let n: number;

  beforeEach(() => {
    process.env.ACCOUNTS_DB = ':memory:';
    accounts = new AccountsService();
    lives = new LivesService(accounts);
    boards = new LeaderboardService(lives);
    n = 0;
  });
  afterEach(() => {
    accounts.onApplicationShutdown();
    if (env === undefined) delete process.env.ACCOUNTS_DB;
    else process.env.ACCOUNTS_DB = env;
  });

  // Signing up hashes a password, which is slow for this many.
  const account = (username: string) =>
    Number(accounts.store.prepare(
      `INSERT INTO accounts (username, password_hash, created_at) VALUES (?, 'x', 0)`,
    ).run(username).lastInsertRowid);
  const life = (accountId: number | undefined, score: number, endedAt: number, more: Partial<LifeRow> = {}) => {
    const visitId = `v${n++}`;
    lives.save(
      [{ id: visitId, accountId, arena: 'a', startedAt: 0, kills: 1, deaths: 1, assists: 0, bestLife: score, ended: true }],
      [{ visitId, life: 1, mode: 'ffa', custom: false, startedAt: endedAt - 1000, endedAt, score, kills: 2, howEnded: 'player', ...more }],
    );
  };
  const names = (now: number, mode: 'ffa' | 'teams' = 'ffa') => boards.get(mode, undefined, now).top.map((e) => `${e.rank} ${e.name} ${e.score}`);
  const noon = MIDNIGHT + 12 * HOUR;

  it('has one place for each account, for its best life; of equals the first to get there leads', () => {
    const [ann, bob, cat] = ['Ann', 'Bob', 'Cat'].map(account);
    life(ann, 100, MIDNIGHT + HOUR);
    life(bob, 300, MIDNIGHT + 2 * HOUR);
    life(ann, 300, MIDNIGHT + HOUR * 3);
    life(cat, 50, MIDNIGHT + HOUR, { howEnded: 'left' });
    life(ann, 200, MIDNIGHT + HOUR * 4);
    expect(names(noon)).toEqual(['1 Bob 300', '2 Ann 300', '3 Cat 50']);
  });

  it('leaves out guests, player-made rooms, lives still going on and lives worth nothing', () => {
    const [ann, bob, cat, dan] = ['Ann', 'Bob', 'Cat', 'Dan'].map(account);
    life(undefined, 900, noon - HOUR);
    life(ann, 800, noon - HOUR, { custom: true });
    life(bob, 700, noon - HOUR, { howEnded: null });
    life(cat, 0, noon - HOUR);
    expect(names(noon)).toEqual([]);
    expect(boards.get('ffa', undefined, noon)).toMatchObject({ top: [], yesterday: null, you: null });
    life(dan, 10, noon - HOUR);
    expect(names(noon + MINUTE)).toEqual(['1 Dan 10']);
    expect([ann, bob, cat, dan].map((id) => lives.allTimeBest(id))).toEqual([0, 0, 0, 10]);
  });

  it('counts a life on the UTC day it ends, and keeps yesterday’s winner in sight', () => {
    const [ann, bob] = ['Ann', 'Bob'].map(account);
    life(ann, 500, MIDNIGHT - 1);
    life(bob, 100, MIDNIGHT, { startedAt: MIDNIGHT - HOUR });
    const board = boards.get('ffa', undefined, noon);
    expect(names(noon)).toEqual(['1 Bob 100']);
    expect(board.yesterday).toMatchObject({ name: 'Ann', score: 500 });
    expect(board.endsAt).toBe(MIDNIGHT + DAY);
    // The copy kept in memory ends with the day.
    expect(names(MIDNIGHT + DAY - 1)).toHaveLength(1);
    expect(names(MIDNIGHT + DAY)).toEqual([]);
    expect(boards.get('ffa', undefined, MIDNIGHT + DAY).yesterday).toMatchObject({ name: 'Bob' });
  });

  it('has a separate board for teams', () => {
    life(account('Ann'), 100, noon - HOUR);
    life(account('Bob'), 90, noon - HOUR, { mode: 'teams' });
    expect(names(noon)).toEqual(['1 Ann 100']);
    expect(names(noon, 'teams')).toEqual(['1 Bob 90']);
  });

  it('shows 20 places and the caller’s own beyond them, without account ids', () => {
    const ids = Array.from({ length: 25 }, (_, i) => account(`P${i}`));
    ids.forEach((id, i) => life(id, 1000 - i, noon - HOUR));
    const board = boards.get('ffa', ids[22], noon);
    expect(board.top).toHaveLength(20);
    expect(board.top[0]).toEqual({ rank: 1, name: 'P0', score: 1000, kills: 2 });
    expect(board.you).toEqual({ today: { rank: 23, name: 'P22', score: 978, kills: 2 }, allTime: 978 });
    // What a guest is told.
    expect(boards.placeFor('ffa', 1000, noon)).toBe(2);
    expect(boards.placeFor('ffa', 981, noon)).toBeNull();
    expect(boards.placeFor('ffa', 982, noon)).toBe(20);
    expect(boards.placeFor('teams', 5, noon)).toBe(1);
    expect(boards.placeFor('teams', 0, noon)).toBeNull();
  });

  it('reads the database at most every 30 s', () => {
    const ann = account('Ann');
    life(ann, 100, noon - HOUR);
    expect(names(noon)).toEqual(['1 Ann 100']);
    const read = jest.spyOn(lives, 'bestLives');
    life(ann, 200, noon);
    expect(names(noon + 29_000)).toEqual(['1 Ann 100']);
    expect(read).not.toHaveBeenCalled();
    expect(names(noon + 30_000)).toEqual(['1 Ann 200']);
  });

  it('is open to guests, and takes only the two modes', async () => {
    const controller = new LeaderboardController(boards, accounts);
    const { token, account: me } = await accounts.signup('Merlin', 'test-password');
    life(me.id, 70, Date.now());
    expect(controller.board().you).toBeNull();
    expect(controller.board('ffa', 'Bearer nonsense').you).toBeNull();
    expect(controller.board('ffa', `Bearer ${token}`).you).toMatchObject({ today: { rank: 1, score: 70 }, allTime: 70 });
    expect(() => controller.board('duel')).toThrow('Mode must be');
  });
});
