import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';

import { FriendsService } from '../../accounts/friends.service';
import { corsOrigins } from '../../cors-origins';
import { GameGateway, type RoomInfo } from '../gateway/game.gateway';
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
import { countTeams, isRoomMode, isTeam, TEAM_NAME, TEAM_SIZE, TEAMS } from '../../../../shared/teams';

const SERVER_FULL = 'All rooms are in use right now. Try again in a few minutes.';

/**
 * Player-made rooms: create, list, join, start, leave. Every handler replies
 * through the ack: `{ error }` or a result. No bots are ever added to them.
 * Running quick matches are public too: listed and joined here, bots included.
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
      (await this.rooms.getAllRooms()).map(
        async ({ roomId }) => (await this.game.describeRoom(roomId)) ?? this.describeQuickMatch(roomId),
      ),
    );
    return { rooms: rooms.filter((r) => r?.visibility === 'public') };
  }

  /** A running quick match, for the public list. Null once it's over, or if it's a player-made room. */
  private async describeQuickMatch(roomId: string): Promise<RoomInfo | null> {
    const meta = await this.rooms.getMeta(roomId);
    if (meta?.kind !== 'quick') return null;
    const start = await this.rooms.getRoomStart(roomId);
    if (!start) return null;
    const players = Object.values(await this.players.getAllPlayersFromRoom(roomId));
    const botCount = players.filter((p) => p.isBot).length;
    if (players.length === botCount) return null; // about to be removed
    return {
      roomId,
      hostSocketId: '',
      hostName: '',
      visibility: 'public',
      durationMs: start.duration,
      status: 'playing',
      startTime: start.startTime,
      playerCount: players.length,
      botCount,
      maxPlayers: MAX_PLAYERS,
      mode: meta.mode,
    };
  }

  @SubscribeMessage('rooms:create')
  create(
    @ConnectedSocket() socket: PlayerSocket,
    @MessageBody() body: { minutes?: unknown; visibility?: unknown; mode?: unknown },
  ) {
    const hostAccountId = socket.accountId;
    if (!hostAccountId) return { error: 'Log in to create a room.' };
    // `mode` is missing from pages loaded before teams existed.
    const { minutes, visibility, mode = 'ffa' } = body ?? {};
    if (!CUSTOM_DURATIONS_MIN.includes(minutes as number)) return { error: 'Pick a match length.' };
    if (visibility !== 'public' && visibility !== 'private') return { error: 'Pick public or private.' };
    if (!isRoomMode(mode)) return { error: 'Pick free for all or teams.' };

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

      const roomId = await this.rooms.createRoom(mode, {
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
      // A quick match is joinable only while it runs: anyone may, just as Find Match would put them there.
      if (!meta || (meta.kind === 'quick' && !meta.startTime)) return { error: 'That room has closed.' };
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
      if (meta.kind === 'custom' && (await this.seatsTaken(socket)) >= MAX_CUSTOM_PLAYERS) return { error: SERVER_FULL };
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

  /** For a match page that may have been refreshed: is this socket still in the match? */
  @SubscribeMessage('match:status')
  async status(@ConnectedSocket() socket: PlayerSocket, @MessageBody() body: { roomId?: unknown }) {
    const roomId = body?.roomId;
    const meta = typeof roomId === 'string' ? await this.rooms.getMeta(roomId) : null;
    if (!meta?.startTime) return { status: 'ended' };
    return { status: socket.data.roomId === roomId ? 'in' : 'running' };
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

      const inRoom = Object.values(await this.players.getAllPlayersFromRoom(roomId));
      if (inRoom.length < CUSTOM_MIN_PLAYERS) return { error: 'You need at least 2 players to start.' };
      if (meta.mode === 'teams') {
        const count = countTeams(inRoom);
        const empty = TEAMS.find((team) => !count[team]);
        if (empty) return { error: `${TEAM_NAME[empty]} needs at least one player.` };
      }

      await this.game.startMatch(roomId, meta.durationMs!);
      return { ok: true };
    });
  }

  /** Switches side in the waiting room. Inside `exclusive`, so two people can't take the last seat. */
  @SubscribeMessage('rooms:setTeam')
  setTeam(@ConnectedSocket() socket: PlayerSocket, @MessageBody() body: { team?: unknown }) {
    const team = body?.team;
    if (!isTeam(team)) return { error: 'Pick a team.' };

    return this.rooms.exclusive(async () => {
      const roomId = socket.data.roomId as string | undefined;
      const meta = roomId ? await this.rooms.getMeta(roomId) : null;
      if (!roomId || !meta) return { error: 'That room has closed.' };
      if (meta.mode !== 'teams') return { error: 'This room has no teams.' };
      if (meta.startTime) return { error: 'Teams are locked once the match starts.' };

      const inRoom = await this.players.getAllPlayersFromRoom(roomId);
      if (!inRoom[socket.id]) return { error: 'That room has closed.' };
      if (inRoom[socket.id].team === team) return { ok: true };
      if (countTeams(Object.values(inRoom))[team] >= TEAM_SIZE) return { error: `${TEAM_NAME[team]} is full.` };

      await this.players.updatePlayerInRoom(roomId, socket.id, { team });
      this.game.server.to(roomId).emit('teamChanged', { id: socket.id, team });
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
