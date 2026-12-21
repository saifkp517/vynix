import { Injectable } from '@nestjs/common';
import { FriendsService } from '../../accounts/friends.service';
import { type PlayerSocket } from '../players/players.types';

/** Which logged-in accounts are connected right now. In memory, like the sockets themselves. */
@Injectable()
export class PresenceService {
  private readonly online = new Map<number, Set<PlayerSocket>>();

  constructor(private readonly friends: FriendsService) {}

  add(socket: PlayerSocket): void {
    if (!socket.accountId) return;
    const sockets = this.online.get(socket.accountId);
    if (sockets) sockets.add(socket);
    else this.online.set(socket.accountId, new Set([socket]));
    this.statusChanged(socket.accountId);
  }

  remove(socket: PlayerSocket): void {
    if (!socket.accountId) return;
    const sockets = this.online.get(socket.accountId);
    if (!sockets?.delete(socket)) return;
    if (sockets.size === 0) this.online.delete(socket.accountId);
    this.statusChanged(socket.accountId);
  }

  isOnline(accountId: number): boolean {
    return this.online.has(accountId);
  }

  /** The rooms an account is in: one per tab, so normally none or one. */
  roomsOf(accountId: number): string[] {
    return [...(this.online.get(accountId) ?? [])]
      .map((s) => s.data?.roomId as string | undefined)
      .filter((id): id is string => !!id);
  }

  /** Tells an account's open tabs to reload their friends list. */
  refresh(accountId: number): void {
    for (const socket of this.online.get(accountId) ?? []) socket.emit('friends:changed');
  }

  /** Tells an account's friends that they came, went, or changed rooms. */
  statusChanged(accountId: number | undefined): void {
    if (!accountId) return;
    try {
      for (const friend of this.friends.listFor(accountId).friends) this.refresh(friend.id);
    } catch (err) {
      console.error('[Presence] Could not notify friends:', err);
    }
  }
}
