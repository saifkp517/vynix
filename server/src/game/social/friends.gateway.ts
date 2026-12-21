import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';

import { FriendsService } from '../../accounts/friends.service';
import { RateLimiter } from '../../accounts/rate-limiter';
import { corsOrigins } from '../../cors-origins';
import { GameGateway } from '../gateway/game.gateway';
import { type PlayerSocket } from '../players/players.types';
import { PresenceService } from './presence.service';

const LOG_IN = { error: 'Log in to use friends.' };

/** Friends over the game socket. Every handler replies through the ack: `{ error }` or a result. */
@WebSocketGateway({ cors: { origin: corsOrigins, credentials: true } })
export class FriendsGateway {
  private readonly requests = new RateLimiter(30, 60 * 60_000);

  constructor(
    private readonly friends: FriendsService,
    private readonly presence: PresenceService,
    private readonly game: GameGateway,
  ) {}

  @SubscribeMessage('friends:list')
  async list(@ConnectedSocket() socket: PlayerSocket) {
    const me = socket.accountId;
    if (!me) return LOG_IN;
    const { friends, incoming, outgoing } = this.friends.listFor(me);
    return {
      incoming,
      outgoing,
      friends: await Promise.all(
        friends.map(async (friend) => {
          const rooms = this.presence.roomsOf(friend.id);
          return {
            ...friend,
            online: this.presence.isOnline(friend.id),
            playing: rooms.length > 0,
            // Only a room they host: that's the one you're allowed into.
            room: (await this.game.hostedRoom(friend.id, rooms)) ?? undefined,
          };
        }),
      ),
    };
  }

  @SubscribeMessage('friends:add')
  add(@ConnectedSocket() socket: PlayerSocket, @MessageBody() body: { username?: unknown }) {
    const me = socket.accountId;
    if (!me) return LOG_IN;
    if (typeof body?.username !== 'string' || !body.username.trim()) return { error: 'Enter a username.' };
    if (!this.requests.allow(String(me))) return { error: 'Too many requests. Try again later.' };

    const result = this.friends.request(me, body.username);
    if ('error' in result) return result;
    return this.changed(me, result.id);
  }

  @SubscribeMessage('friends:accept')
  accept(@ConnectedSocket() socket: PlayerSocket, @MessageBody() body: { accountId?: unknown }) {
    const me = socket.accountId;
    if (!me) return LOG_IN;
    const other = Number(body?.accountId);
    if (!Number.isInteger(other) || !this.friends.accept(me, other)) {
      return { error: 'That request is no longer there.' };
    }
    return this.changed(me, other);
  }

  /** Unfriend, decline or cancel. */
  @SubscribeMessage('friends:remove')
  remove(@ConnectedSocket() socket: PlayerSocket, @MessageBody() body: { accountId?: unknown }) {
    const me = socket.accountId;
    if (!me) return LOG_IN;
    const other = Number(body?.accountId);
    if (Number.isInteger(other)) this.friends.remove(me, other);
    return this.changed(me, other);
  }

  private changed(me: number, other: number) {
    this.presence.refresh(me);
    this.presence.refresh(other);
    return { ok: true };
  }
}
