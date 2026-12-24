import { AccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';

describe('GET /accounts/me/stats', () => {
  let accounts: AccountsService;
  let controller: AccountsController;
  const env = process.env.ACCOUNTS_DB;

  beforeEach(() => {
    process.env.ACCOUNTS_DB = ':memory:';
    accounts = new AccountsService();
    controller = new AccountsController(accounts);
  });
  afterEach(() => {
    accounts.onApplicationShutdown();
    jest.restoreAllMocks();
    if (env === undefined) delete process.env.ACCOUNTS_DB;
    else process.env.ACCOUNTS_DB = env;
  });

  const save = (accountId: number, matchId: string, socketId: string, score: number) =>
    accounts.saveMatchResults([{
      matchId, socketId, accountId, kills: 2, deaths: 1, assists: 1, score, finished: true,
    }]);

  it('needs a session', () => {
    expect(() => controller.myStats()).toThrow('Not logged in.');
    expect(() => controller.myStats('Bearer nonsense')).toThrow('Not logged in.');
  });

  it('is all zeros before the first match', async () => {
    const { token } = await accounts.signup('Merlin', 'test-password');
    expect(controller.myStats(`Bearer ${token}`)).toEqual({
      totals: { matches: 0, kills: 0, deaths: 0, assists: 0, bestScore: 0 },
      recent: [],
    });
  });

  it('totals every match, lists the latest 50, and shows only the caller’s', async () => {
    const { token, account } = await accounts.signup('Merlin', 'test-password');
    const other = await accounts.signup('Morgana', 'test-password');
    const clock = jest.spyOn(Date, 'now');
    for (let i = 0; i < 60; i++) {
      clock.mockReturnValue(1_000_000 + i);
      // The oldest is the best one, so it isn't among those listed.
      save(account.id, `m${i}`, 's1', i === 0 ? 900 : 100);
    }
    // Left the newest match and came back: still one match.
    save(account.id, 'm59', 's2', 50);
    save(other.account.id, 'm59', 's3', 5000);
    clock.mockRestore();

    const { totals, recent } = controller.myStats(`Bearer ${token}`);
    expect(totals).toEqual({ matches: 60, kills: 122, deaths: 61, assists: 61, bestScore: 900 });
    expect(recent).toHaveLength(50);
    expect(recent[0]).toEqual({
      matchId: 'm59', kills: 4, deaths: 2, assists: 2, score: 150, finished: 1, endedAt: 1_000_059,
    });
    expect(recent[49]).toMatchObject({ matchId: 'm10' });
  });
});
