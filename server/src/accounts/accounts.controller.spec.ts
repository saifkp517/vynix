import { AccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';
import { LivesService } from './lives.service';

describe('GET /accounts/me/stats', () => {
  let accounts: AccountsService;
  let lives: LivesService;
  let controller: AccountsController;
  const env = process.env.ACCOUNTS_DB;

  beforeEach(() => {
    process.env.ACCOUNTS_DB = ':memory:';
    accounts = new AccountsService();
    lives = new LivesService(accounts);
    controller = new AccountsController(accounts);
  });
  afterEach(() => {
    accounts.onApplicationShutdown();
    jest.restoreAllMocks();
    if (env === undefined) delete process.env.ACCOUNTS_DB;
    else process.env.ACCOUNTS_DB = env;
  });

  /** From before arenas: one row per stay in a timed match. */
  const oldMatch = (accountId: number, matchId: string, playerId: string, score: number) =>
    accounts.store
      .prepare('INSERT INTO match_results VALUES (?, ?, ?, 2, 1, 1, ?, 1, ?)')
      .run(matchId, playerId, accountId, score, Date.now());
  const visit = (accountId: number, id: string, bestLife: number, custom = false) =>
    lives.save(
      [{ id, accountId, arena: 'a', startedAt: 1, kills: 5, deaths: 3, assists: 1, bestLife, ended: true }],
      [{ visitId: id, life: 1, mode: 'ffa', custom, startedAt: 1, endedAt: Date.now(), score: bestLife, kills: 5, howEnded: 'player' }],
    );

  it('needs a session', () => {
    expect(() => controller.myStats()).toThrow('Not logged in.');
    expect(() => controller.myStats('Bearer nonsense')).toThrow('Not logged in.');
  });

  it('is all zeros before the first visit', async () => {
    const { token } = await accounts.signup('Merlin', 'test-password');
    expect(controller.myStats(`Bearer ${token}`)).toEqual({
      totals: { visits: 0, kills: 0, deaths: 0, assists: 0, bestLife: 0 },
      recent: [],
    });
  });

  it('totals every visit and old match, lists the latest 50, and shows only the caller’s', async () => {
    const { token, account } = await accounts.signup('Merlin', 'test-password');
    const other = await accounts.signup('Morgana', 'test-password');
    const clock = jest.spyOn(Date, 'now');
    for (let i = 0; i < 30; i++) {
      clock.mockReturnValue(1_000_000 + i);
      oldMatch(account.id, `m${i}`, 's1', 9000);
    }
    // Left the newest old match and came back: still one match.
    oldMatch(account.id, 'm29', 's2', 50);
    for (let i = 0; i < 30; i++) {
      clock.mockReturnValue(2_000_000 + i);
      visit(account.id, `v${i}`, i === 0 ? 900 : i === 1 ? 2000 : 100, i === 1);
    }
    visit(other.account.id, 'v-other', 5000);
    clock.mockRestore();

    const { totals, recent } = controller.myStats(`Bearer ${token}`);
    // A whole match's score is no life's, and a player-made room's lives don't count.
    expect(totals).toEqual({ visits: 60, kills: 31 * 2 + 30 * 5, deaths: 31 + 90, assists: 61, bestLife: 900 });
    expect(recent).toHaveLength(50);
    expect(recent[0]).toEqual({ id: 'v29', kills: 5, deaths: 3, assists: 1, score: 100, endedAt: 2_000_029 });
    expect(recent[30]).toEqual({ id: 'm29', kills: 4, deaths: 2, assists: 2, score: 9050, endedAt: 1_000_029 });
    expect(recent[49]).toMatchObject({ id: 'm10' });
  });
});
