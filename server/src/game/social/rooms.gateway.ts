import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';

import { FriendsService } from '../../accounts/friends.service';
import { corsOrigins } from '../../cors-origins';
import { GameGateway } from '../gateway/game.gateway';
import { PlayersService } from '../players/players.service';
import { type PlayerSocket } from '../players/players.types';
import {
  CUSTOM_DURATIONS_MIN,
  CUSTOM_MIN_PLAYERS,
  MAX_CUSTOM_PLAYERS,
  MAX_OPEN_ROOMS,
  MAX_PLAYERS,
  WAITING_ROOM_MAX_MS,
} from '../rooms/rooms.constants';
import { RoomsService } from '../rooms/rooms.service';

const SERVER_FULL = 'All rooms are in use right now. Try again in a few minutes.';

/**
 * Player-made rooms: create, list, join, start, leave. Every handler replies
 * through the ack: `{ error }` or a result. No bots are ever added here.
 */
@WebSocketGateway({ cors: { origin: corsOrigins, credentials: true } })
export class RoomsGateway {
  constructor(
    private readonly rooms: RoomsService,
    private readonly players: PlayersService,
    private readonly friends: FriendsService,
    private readonly game: GameGateway,
  ) {}

  @SubscribeMessage('rooms:list')
  async list() {
    const rooms = await Promise.all(
      (await this.rooms.getAllRooms()).map(({ roomId }) => this.game.describeRoom(roomId)),
    );
    return { rooms: rooms.filter((r) => r?.visibility === 'public') };
  }

  @SubscribeMessage('rooms:create')
  create(
    @ConnectedSocket() socket: PlayerSocket,
    @MessageBody() body: { minutes?: unknown; visibility?: unknown },
  ) {
    const hostAccountId = socket.accountId;
    if (!hostAccountId) return { error: 'Log in to create a room.' };
    const { minutes, visibility } = body ?? {};
    if (!CUSTOM_DURATIONS_MIN.includes(minutes as number)) return { error: 'Pick a match length.' };
    if (visibility !== 'public' && visibility !== 'private') return { error: 'Pick public or private.' };

    return this.rooms.exclusive(async () => {
      const open = await this.rooms.getAllRooms();
      for (const { roomId } of open) {
        // Another tab of the same account; this tab's own room is left below.
        if (roomId === socket.data.roomId) continue;
        if ((await this.rooms.getMeta(roomId))?.hostAccountId === hostAccountId) {
          return { error: `You’re already hosting room ${roomId}.` };
        }
      }
      if (open.length >= MAX_OPEN_ROOMS || (await this.seatsTaken(socket)) >= MAX_CUSTOM_PLAYERS) {
        return { error: SERVER_FULL };
      }
      await this.game.leaveCurrentRoom(socket);
      if (!socket.connected) return { error: 'Disconnected.' };

      const roomId = await this.rooms.createRoom({
        hostAccountId,
        hostSocketId: socket.id,
        hostName: socket.username,
        visibility,
        durationMs: (minutes as number) * 60_000,
      });
      this.rooms.scheduleEnd(
        roomId,
        () => this.game.closeRoom(roomId, 'The room closed because the match wasn’t started.'),
        WAITING_ROOM_MAX_MS,
      );
      await this.game.joinSocketToRoom(socket, roomId);
      return { room: await this.game.describeRoom(roomId) };
    });
  }

  @SubscribeMessage('rooms:join')
  join(
    @ConnectedSocket() socket: PlayerSocket,
    @MessageBody() body: { roomId?: unknown; username?: unknown },
  ) {
    const roomId = body?.roomId;
    if (typeof roomId !== 'string' || !/^\d{4}$/.test(roomId)) return { error: 'That room has closed.' };

    return this.rooms.exclusive(async () => {
      const meta = await this.rooms.getMeta(roomId);
      if (meta?.kind !== 'custom') return { error: 'That room has closed.' };
      if (socket.data.roomId === roomId) return { room: await this.game.describeRoom(roomId) };

      const me = socket.accountId;
      if (meta.visibility === 'private') {
        const host = meta.hostAccountId;
        if (!me || !host || (me !== host && !this.friends.areFriends(me, host))) {
          return { error: 'This room is private. Only the host’s friends can join.' };
        }
      }
      const inRoom = Object.values(await this.players.getAllPlayersFromRoom(roomId));
      if (inRoom.length >= MAX_PLAYERS) return { error: 'That room is full.' };
      if ((await this.seatsTaken(socket)) >= MAX_CUSTOM_PLAYERS) return { error: SERVER_FULL };
      if (me && inRoom.some((p) => p.accountId === me)) {
        return { error: 'You’re already in this room in another tab.' };
      }
      const nameError = this.game.setGuestName(socket, body.username);
      if (nameError) return { error: nameError };

      await this.game.leaveCurrentRoom(socket);
      if (!socket.connected) return { error: 'Disconnected.' };
      await this.game.joinSocketToRoom(socket, roomId);
      return { room: await this.game.describeRoom(roomId) };
    });
  }

  // Players across all player-made rooms, not counting `socket`, who is about to move.
  private async seatsTaken(socket: PlayerSocket): Promise<number> {
    let seats = 0;
    for (const { roomId, playerCount } of await this.rooms.getAllRooms()) {
      if ((await this.rooms.getMeta(roomId))?.kind !== 'custom') continue;
      seats += playerCount - (socket.data.roomId === roomId ? 1 : 0);
    }
    return seats;
  }

  @SubscribeMessage('rooms:start')
  start(@ConnectedSocket() socket: PlayerSocket) {
    return this.rooms.exclusive(async () => {
      const roomId = socket.data.roomId as string | undefined;
      const meta = roomId ? await this.rooms.getMeta(roomId) : null;
      if (!roomId || meta?.kind !== 'custom') return { error: 'That room has closed.' };
      if (meta.hostSocketId !== socket.id) return { error: 'Only the host can start the match.' };
      if (meta.startTime) return { ok: true };

      const count = Object.keys(await this.players.getAllPlayersFromRoom(roomId)).length;
      if (count < CUSTOM_MIN_PLAYERS) return { error: 'You need at least 2 players to start.' };

      await this.game.startMatch(roomId, meta.durationMs!);
      return { ok: true };
    });
  }

  @SubscribeMessage('rooms:leave')
  leave(@ConnectedSocket() socket: PlayerSocket) {
    return this.rooms.exclusive(async () => {
      await this.game.leaveCurrentRoom(socket);
      return { ok: true };
    });
  }
}
