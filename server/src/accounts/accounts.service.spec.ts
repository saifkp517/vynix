import { AccountsService } from './accounts.service';
import { RateLimiter } from './rate-limiter';

describe('AccountsService', () => {
  let accounts: AccountsService;
  const env = process.env.ACCOUNTS_DB;

  beforeEach(() => {
    process.env.ACCOUNTS_DB = ':memory:';
    accounts = new AccountsService();
  });
  afterEach(() => {
    accounts.onApplicationShutdown();
    jest.restoreAllMocks();
    if (env === undefined) delete process.env.ACCOUNTS_DB;
    else process.env.ACCOUNTS_DB = env;
  });

  it('signs up, resolves the session, and logs out', async () => {
    const { token, account } = await accounts.signup('Merlin', 'test-password');
    expect(accounts.accountFor(token)).toEqual(account);
    accounts.logout(token);
    expect(accounts.accountFor(token)).toBeNull();
  });

  it('logs in case-insensitively and rejects a wrong password', async () => {
    await accounts.signup('Merlin', 'test-password');
    const { account } = await accounts.login('merlin', 'test-password');
    expect(account.username).toBe('Merlin');
    await expect(accounts.login('Merlin', 'nope-nope')).rejects.toThrow('Wrong');
    await expect(accounts.login('Nobody', 'nope-nope')).rejects.toThrow('Wrong');
  });

  it('gives a name to only one of two simultaneous sign-ups', async () => {
    const results = await Promise.allSettled([
      accounts.signup('Merlin', 'test-password'),
      accounts.signup('MERLIN', 'test-password'),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(accounts.isRegistered(' merlin ')).toBe(true);
  });

  it('saves a match result once, and keeps the finished one', async () => {
    const { account } = await accounts.signup('Merlin', 'test-password');
    const result = {
      matchId: 'r1', playerId: 's1', accountId: account.id,
      kills: 3, deaths: 1, assists: 2, score: 400, finished: true,
    };
    accounts.saveMatchResults([{ ...result, kills: 2, finished: false }]); // a checkpoint
    accounts.saveMatchResults([result]);
    accounts.saveMatchResults([{ ...result, score: 1, finished: false }]);
    accounts.saveMatchResults([{ ...result, matchId: 'r2', finished: false }]);
    const saved = accounts.matchResultsFor(account.id);
    expect(saved).toHaveLength(2);
    expect(saved.find((r) => r.matchId === 'r1')).toMatchObject({
      kills: 3, deaths: 1, assists: 2, score: 400, finished: 1,
    });
  });

  it('expires sessions after 30 days', async () => {
    const { token } = await accounts.signup('Merlin', 'test-password');
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 31 * 24 * 60 * 60_000);
    expect(accounts.accountFor(token)).toBeNull();
  });
});

describe('RateLimiter', () => {
  it('blocks past the limit and recovers after the window', () => {
    const limiter = new RateLimiter(2, 1000);
    expect([limiter.allow('a', 0), limiter.allow('a', 1), limiter.allow('a', 2)]).toEqual([true, true, false]);
    expect(limiter.allow('b', 2)).toBe(true);
    expect(limiter.allow('a', 1000)).toBe(true);
  });
});
