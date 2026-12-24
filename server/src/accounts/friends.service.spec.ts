import { AccountsService } from './accounts.service';
import { FriendsService } from './friends.service';

describe('FriendsService', () => {
  const env = process.env.ACCOUNTS_DB;
  let accounts: AccountsService;
  let friends: FriendsService;
  let ann: number;
  let bob: number;

  beforeEach(async () => {
    process.env.ACCOUNTS_DB = ':memory:';
    accounts = new AccountsService();
    friends = new FriendsService(accounts);
    ann = (await accounts.signup('Ann', 'test-password')).account.id;
    bob = (await accounts.signup('Bob', 'test-password')).account.id;
  });
  afterEach(() => {
    accounts.onApplicationShutdown();
    if (env === undefined) delete process.env.ACCOUNTS_DB;
    else process.env.ACCOUNTS_DB = env;
  });

  it('needs the other side to accept', () => {
    expect(friends.request(ann, 'bob')).toEqual({ id: bob, username: 'Bob' });
    expect(friends.areFriends(ann, bob)).toBe(false);
    expect(friends.listFor(ann).outgoing).toHaveLength(1);
    expect(friends.listFor(bob).incoming).toHaveLength(1);

    expect(friends.accept(ann, bob)).toBe(false); // can't accept your own request
    expect(friends.accept(bob, ann)).toBe(true);
    expect(friends.areFriends(ann, bob)).toBe(true);
    expect(friends.areFriends(bob, ann)).toBe(true);
  });

  it('turns crossing requests into a friendship', () => {
    friends.request(ann, 'Bob');
    friends.request(bob, 'Ann');
    expect(friends.areFriends(ann, bob)).toBe(true);
    expect(friends.listFor(ann).friends).toEqual([{ id: bob, username: 'Bob' }]);
  });

  it('refuses unknown names, yourself and repeats', () => {
    expect(friends.request(ann, 'Nobody')).toHaveProperty('error');
    expect(friends.request(ann, 'ANN')).toHaveProperty('error');
    friends.request(ann, 'Bob');
    expect(friends.request(ann, 'Bob')).toHaveProperty('error');
  });

  it('removes from either side', () => {
    friends.request(ann, 'Bob');
    friends.accept(bob, ann);
    expect(friends.remove(bob, ann)).toBe(true);
    expect(friends.areFriends(ann, bob)).toBe(false);
  });
});
