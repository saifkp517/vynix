import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import { randomUUID } from 'node:crypto';

import { FriendsService } from '../../accounts/friends.service';
import { gatewayOptions } from '../gateway/gateway-options';
import { GameGateway, type RoomInfo } from '../gateway/game.gateway';
import { PlayersService } from '../players/players.service';
import { type PlayerSocket } from '../players/players.types';
import {
  CUSTOM_MIN_PLAYERS,
  MAX_CUSTOM_PLAYERS,
  MAX_OPEN_ROOMS,
  MAX_PLAYERS,
  SERVER_FULL,
  WAITING_ROOM_MAX_MS,
} from '../rooms/rooms.constants';
import { RoomsService } from '../rooms/rooms.service';
import { canJoinTeam, countTeams, isRoomMode, isTeam, TEAM_NAME, TEAM_SIZE, TEAMS } from '../../../../shared/teams';

const ROOMS_FULL = 'All player-made rooms are in use right now. Try again in a few minutes.';

/**
 * Player-made rooms: create, list, join, start, leave. Every handler replies
 * through the ack: `{ error }` or a result. No bots are ever added to them.
 * The arenas Find Match fills are public too: listed and joined here, bots included.
 */
@WebSocketGateway(gatewayOptions)
export class RoomsGateway {
  constructor(
    private readonly rooms: RoomsService,
    private readonly players: PlayersService,
    private readonly friends: FriendsService,
    private readonly game: GameGateway,
  ) {}

  @SubscribeMessage('rooms:list')
  list() {
    const rooms = this.rooms
      .getAllRooms()
      .map(({ roomId }) => this.game.describeRoom(roomId) ?? this.describeQuickMatch(roomId));
    return { rooms: rooms.filter((r) => r?.visibility === 'public') };
  }

  /** An arena Find Match fills, for the public list. Null if it's a player-made room. */
  private describeQuickMatch(roomId: string): RoomInfo | null {
    const meta = this.rooms.getMeta(roomId);
    if (meta?.kind !== 'quick') return null;
    if (!meta.startTime) return null;
    const players = Object.values(this.players.getEveryoneInRoom(roomId));
    const botCount = players.filter((p) => p.isBot).length;
    if (players.length === botCount) return null; // about to be removed
    return {
      roomId,
      hostId: '',
      hostName: '',
      visibility: 'public',
      status: 'playing',
      startTime: meta.startTime,
      playerCount: players.length,
      botCount,
      maxPlayers: MAX_PLAYERS,
      mode: meta.mode,
    };
  }

  @SubscribeMessage('rooms:create')
  create(
    @ConnectedSocket() socket: PlayerSocket,
    @MessageBody() body: { visibility?: unknown; mode?: unknown; resumeToken?: unknown },
  ) {
    const hostAccountId = socket.accountId;
    if (!hostAccountId) return { error: 'Log in to create a room.' };
    // `mode` is missing from pages loaded before teams existed.
    const { visibility, mode = 'ffa' } = body ?? {};
    if (visibility !== 'public' && visibility !== 'private') return { error: 'Pick public or private.' };
    if (!isRoomMode(mode)) return { error: 'Pick free for all or teams.' };

    return this.rooms.exclusive(() => {
      const open = this.rooms.getAllRooms();
      if (open.length >= MAX_OPEN_ROOMS || this.seatsTaken(socket) >= MAX_CUSTOM_PLAYERS) {
        return { error: ROOMS_FULL };
      }
      if (this.game.isServerFull(socket, body.resumeToken)) return { error: SERVER_FULL };
      this.game.leaveForAnother(socket, body.resumeToken);

      const playerId = randomUUID();
      const roomId = this.rooms.createRoom(mode, {
        hostAccountId,
        hostId: playerId,
        hostName: socket.username,
        visibility,
      });
      this.rooms.scheduleClose(
        roomId,
        () => this.game.closeRoom(roomId, 'The room closed because it wasn’t started.'),
        WAITING_ROOM_MAX_MS,
      );
      this.game.joinSocketToRoom(socket, roomId, playerId);
      return { room: this.game.describeRoom(roomId) };
    });
  }

  @SubscribeMessage('rooms:join')
  join(
    @ConnectedSocket() socket: PlayerSocket,
    @MessageBody() body: { roomId?: unknown; username?: unknown; resumeToken?: unknown },
  ) {
    const roomId = body?.roomId;
    if (typeof roomId !== 'string' || !/^\d{4}$/.test(roomId)) return { error: 'That room has closed.' };

    return this.rooms.exclusive(() => {
      const meta = this.rooms.getMeta(roomId);
      // A quick match is joinable only while it runs: anyone may, just as Find Match would put them there.
      if (!meta || (meta.kind === 'quick' && !meta.startTime)) return { error: 'That room has closed.' };
      // Their own place in it, on this connection or another: carry on.
      if (this.game.resumeIn(socket, roomId, body.resumeToken)) return { room: this.game.describeRoom(roomId) };

      const me = socket.accountId;
      if (meta.visibility === 'private') {
        const host = meta.hostAccountId;
        if (!me || !host || (me !== host && !this.friends.areFriends(me, host))) {
          return { error: 'This room is private. Only the host’s friends can join.' };
        }
      }
      if (this.players.countRealPlayers(roomId) >= MAX_PLAYERS) return { error: 'That room is full.' };
      if (meta.kind === 'custom' && this.seatsTaken(socket) >= MAX_CUSTOM_PLAYERS) return { error: ROOMS_FULL };
      if (this.game.isServerFull(socket, body.resumeToken)) return { error: SERVER_FULL };
      const nameError = this.game.setGuestName(socket, body.username);
      if (nameError) return { error: nameError };

      this.game.leaveForAnother(socket, body.resumeToken);
      this.game.joinSocketToRoom(socket, roomId);
      return { room: this.game.describeRoom(roomId) };
    });
  }

  // Players across all player-made rooms, not counting `socket`, who is about to move.
  private seatsTaken(socket: PlayerSocket): number {
    let seats = 0;
    for (const { roomId, playerCount } of this.rooms.getAllRooms()) {
      if (this.rooms.getMeta(roomId)?.kind !== 'custom') continue;
      seats += playerCount - (socket.data.roomId === roomId ? 1 : 0);
    }
    return seats;
  }

  @SubscribeMessage('rooms:start')
  start(@ConnectedSocket() socket: PlayerSocket) {
    return this.rooms.exclusive(() => {
      const roomId = socket.data.roomId;
      const meta = roomId ? this.rooms.getMeta(roomId) : null;
      if (!roomId || meta?.kind !== 'custom') return { error: 'That room has closed.' };
      if (meta.hostId !== socket.data.playerId) return { error: 'Only the host can start the match.' };
      if (meta.startTime) return { ok: true };

      const inRoom = Object.values(this.players.getAllPlayersFromRoom(roomId));
      if (inRoom.length < CUSTOM_MIN_PLAYERS) return { error: 'You need at least 2 players to start.' };
      if (meta.mode === 'teams') {
        const count = countTeams(inRoom);
        const empty = TEAMS.find((team) => !count[team]);
        if (empty) return { error: `${TEAM_NAME[empty]} needs at least one player.` };
      }

      this.game.startMatch(roomId);
      return { ok: true };
    });
  }

  /** Switches side in the waiting room. Inside `exclusive`, so two people can't take the last seat. */
  @SubscribeMessage('rooms:setTeam')
  setTeam(@ConnectedSocket() socket: PlayerSocket, @MessageBody() body: { team?: unknown }) {
    const team = body?.team;
    if (!isTeam(team)) return { error: 'Pick a team.' };

    return this.rooms.exclusive(() => {
      const roomId = socket.data.roomId;
      const meta = roomId ? this.rooms.getMeta(roomId) : null;
      if (!roomId || !meta) return { error: 'That room has closed.' };
      if (meta.mode !== 'teams') return { error: 'This room has no teams.' };
      if (meta.startTime) return { error: 'Teams are locked once the match starts.' };

      const inRoom = this.players.getAllPlayersFromRoom(roomId);
      const { playerId } = socket.data;
      if (!playerId || !inRoom[playerId]) return { error: 'That room has closed.' };
      if (inRoom[playerId].team === team) return { ok: true };
      if (countTeams(Object.values(inRoom))[team] >= TEAM_SIZE) return { error: `${TEAM_NAME[team]} is full.` };
      const others = Object.entries(inRoom).filter(([id]) => id !== playerId).map(([, p]) => p);
      if (!canJoinTeam(team, others)) return { error: `${TEAM_NAME[team]} is too far ahead. Even up the teams first.` };

      this.players.updatePlayerInRoom(roomId, playerId, { team });
      this.game.server.to(roomId).emit('teamChanged', { id: playerId, team });
      return { ok: true };
    });
  }

  @SubscribeMessage('rooms:leave')
  leave(@ConnectedSocket() socket: PlayerSocket) {
    return this.rooms.exclusive(() => {
      this.game.leaveCurrentRoom(socket);
      return { ok: true };
    });
  }
}
