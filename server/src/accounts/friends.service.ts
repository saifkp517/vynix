import { Injectable } from '@nestjs/common';
import { AccountsService, type Account } from './accounts.service';

const MAX_LINKS = 200; // friends + requests, per account

export interface FriendLists {
  friends: Account[];
  incoming: Account[];
  outgoing: Account[];
}

/** Friendships and friend requests: one row per pair, `accepted` once both agree. */
@Injectable()
export class FriendsService {
  constructor(private readonly accounts: AccountsService) {}

  listFor(accountId: number): FriendLists {
    const rows = this.accounts.store
      .prepare(
        `SELECT a.id, a.username, f.accepted, f.requester_id AS requesterId
         FROM friendships f
         JOIN accounts a ON a.id = CASE f.requester_id WHEN :me THEN f.addressee_id ELSE f.requester_id END
         WHERE f.requester_id = :me OR f.addressee_id = :me
         ORDER BY a.username COLLATE NOCASE`,
      )
      .all({ me: accountId }) as unknown as (Account & { accepted: number; requesterId: number })[];

    const lists: FriendLists = { friends: [], incoming: [], outgoing: [] };
    for (const { id, username, accepted, requesterId } of rows) {
      const list = accepted ? 'friends' : requesterId === accountId ? 'outgoing' : 'incoming';
      lists[list].push({ id, username });
    }
    return lists;
  }

  areFriends(a: number, b: number): boolean {
    return this.link(a, b)?.accepted === 1;
  }

  /** Asks `username` to be friends; accepts instead if they already asked. Returns the other account. */
  request(me: number, username: string): Account | { error: string } {
    const other = this.accounts.findByUsername(username);
    if (!other) return { error: 'No player with that username.' };
    if (other.id === me) return { error: 'That’s you.' };

    const existing = this.link(me, other.id);
    if (existing?.accepted) return { error: `You’re already friends with ${other.username}.` };
    if (existing?.requester_id === me) return { error: `You already asked ${other.username}.` };
    if (existing) {
      this.accept(me, other.id);
      return other;
    }
    if (this.count(me) >= MAX_LINKS) return { error: 'Your friends list is full.' };
    if (this.count(other.id) >= MAX_LINKS) return { error: 'Their friends list is full.' };

    this.accounts.store
      .prepare(
        'INSERT INTO friendships (requester_id, addressee_id, accepted, created_at) VALUES (?, ?, 0, ?)',
      )
      .run(me, other.id, Date.now());
    return other;
  }

  /** Accepts a request `from` sent to `me`; false if there isn't one. */
  accept(me: number, from: number): boolean {
    return !!this.accounts.store
      .prepare(
        'UPDATE friendships SET accepted = 1 WHERE requester_id = ? AND addressee_id = ? AND accepted = 0',
      )
      .run(from, me).changes;
  }

  /** Unfriends, declines or cancels: whatever links the two. */
  remove(me: number, other: number): boolean {
    return !!this.accounts.store
      .prepare(
        `DELETE FROM friendships
         WHERE (requester_id = :a AND addressee_id = :b) OR (requester_id = :b AND addressee_id = :a)`,
      )
      .run({ a: me, b: other }).changes;
  }

  private link(a: number, b: number) {
    return this.accounts.store
      .prepare(
        `SELECT requester_id, accepted FROM friendships
         WHERE (requester_id = :a AND addressee_id = :b) OR (requester_id = :b AND addressee_id = :a)`,
      )
      .get({ a, b }) as { requester_id: number; accepted: number } | undefined;
  }

  private count(id: number): number {
    const row = this.accounts.store
      .prepare('SELECT COUNT(*) AS n FROM friendships WHERE requester_id = :id OR addressee_id = :id')
      .get({ id }) as { n: number };
    return row.n;
  }
}
