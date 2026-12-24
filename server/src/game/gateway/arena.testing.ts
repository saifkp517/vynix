// The whole game server minus the network, for tests: every real service wired
// to GameGateway, with stand-ins for socket.io and its connections.
import { EventEmitter } from 'node:events';
import { Vector3 } from 'three';

jest.mock('uuid', () => ({ v4: () => jest.requireActual<typeof import('node:crypto')>('node:crypto').randomUUID() }));

import { AccountsService } from '../../accounts/accounts.service';
import { LeaderboardService } from '../../accounts/leaderboard.service';
import { LivesService } from '../../accounts/lives.service';
import { FriendsService } from '../../accounts/friends.service';
import { ReplaysService } from '../../stats/replays.service';
import { StatsService } from '../../stats/stats.service';
import { BotsService } from '../bots/bots.service';
import { CombatService } from '../combat/combat.service';
import { FireballService } from '../combat/fireball.service';
import { ManaService } from '../combat/mana.service';
import { PotionsService } from '../combat/potions.service';
import { StompService } from '../combat/stomp.service';
import { MatchmakingService } from '../matchmaking/matchmaking.service';
import { MovementService } from '../movement/movement.service';
import { PhysicsService } from '../physics/physics.service';
import { PlayersService } from '../players/players.service';
import { type Player, type PlayerSocket } from '../players/players.types';
import { RoomsService } from '../rooms/rooms.service';
import { PresenceService } from '../social/presence.service';
import { RoomsGateway } from '../social/rooms.gateway';
import { SocketStateService } from '../socket-state/socket-state.service';
import { TerrainService } from '../terrain/terrain.service';
import { VisitsService } from '../visits/visits.service';
import { GameGateway } from './game.gateway';

/* eslint-disable @typescript-eslint/no-explicit-any */

class FakeServer {
  readonly rooms = new Map<string, Set<string>>();
  readonly sockets = { sockets: new Map<string, FakeSocket>(), adapter: { rooms: this.rooms } };
  readonly engine = new EventEmitter();

  of() {
    return { adapter: { broadcast: () => {} } };
  }

  to(room: string, except: string[] = []) {
    return {
      emit: (event: string, ...args: any[]) => {
        for (const id of this.rooms.get(room) ?? []) {
          if (!except.includes(id)) this.sockets.sockets.get(id)?.receive(event, args);
        }
      },
      except: (id: string) => this.to(room, [...except, id]),
    };
  }

  in(room: string) {
    return { socketsLeave: (left: string) => this.rooms.get(room)?.forEach((id) => this.sockets.sockets.get(id)?.leave(left)) };
  }

  emit(event: string, ...args: any[]) {
    for (const socket of this.sockets.sockets.values()) socket.receive(event, args);
  }
}

let nextSocket = 1;

export class FakeSocket {
  readonly id = `socket-${nextSocket++}`;
  readonly data: Record<string, any> = {};
  readonly conn = {};
  readonly handshake: { auth: Record<string, unknown> };
  connected = true;
  log: { event: string; args: any[] }[] = [];

  constructor(private readonly server: FakeServer, token?: string) {
    this.handshake = { auth: { token } };
    server.sockets.sockets.set(this.id, this);
    void this.join(this.id);
  }

  receive(event: string, args: any[]) {
    if (this.connected) this.log.push({ event, args });
  }
  emit(event: string, ...args: any[]) {
    this.receive(event, args);
  }
  join(room: string) {
    if (!this.server.rooms.has(room)) this.server.rooms.set(room, new Set());
    this.server.rooms.get(room)!.add(this.id);
  }
  leave(room: string) {
    this.server.rooms.get(room)?.delete(this.id);
  }
  to(room: string) {
    return this.server.to(room, [this.id]);
  }

  /** Payloads of every `event` received so far. */
  got(event: string): any[] {
    return this.log.filter((l) => l.event === event).map((l) => l.args[0]);
  }
  last(event: string): any {
    return this.got(event).at(-1);
  }
  get playerId(): string {
    return this.last('roomAssigned').playerId;
  }
  get resumeToken(): string | undefined {
    return this.got('roomAssigned').map((r) => r.resumeToken).filter(Boolean).at(-1);
  }
}

export function arena() {
  const env = process.env.ACCOUNTS_DB;
  process.env.ACCOUNTS_DB = ':memory:';
  const accounts = new AccountsService();
  const players = new PlayersService();
  const rooms = new RoomsService(players);
  const terrain = new TerrainService();
  const physics = new PhysicsService(players, terrain);
  const replays = new ReplaysService();
  if (env === undefined) delete process.env.ACCOUNTS_DB;
  else process.env.ACCOUNTS_DB = env;
  const mana = new ManaService();
  const potions = new PotionsService(players, physics);
  const combat = new CombatService(players, physics, potions, mana);
  const movement = new MovementService(players, physics, replays);
  const fireballs = new FireballService(players, physics, combat, mana);
  const stomps = new StompService(players, physics, combat, mana);
  const bots = new BotsService(players, movement, physics, combat, fireballs, terrain, potions, rooms, mana, stomps);
  // Bots stand still: these tests are about who is there, not how bots play.
  (bots as any).tickBot = () => {};
  const friends = new FriendsService(accounts);
  const presence = new PresenceService(friends);
  const visits = new VisitsService();
  const lives = new LivesService(accounts);
  const stats = new StatsService(accounts, lives);
  const gateway = new GameGateway(
    new SocketStateService(), new MatchmakingService(players, physics), rooms, players, movement, combat, fireballs, stomps,
    potions, mana, physics, bots, accounts, presence, stats, replays, visits, lives, new LeaderboardService(lives),
  );
  const lobby = new RoomsGateway(rooms, players, friends, gateway);
  const server = new FakeServer();
  gateway.server = server as any;
  gateway.afterInit();

  const connect = (token?: string) => {
    const socket = new FakeSocket(server, token);
    gateway.handleConnection(socket as unknown as PlayerSocket);
    return socket;
  };
  const real = (socket: FakeSocket) => socket as unknown as PlayerSocket;
  /** The connection is lost (or the tab closed), and the server has noticed. */
  const drop = (socket: FakeSocket) => {
    socket.connected = false;
    server.sockets.sockets.delete(socket.id);
    for (const ids of server.rooms.values()) ids.delete(socket.id);
    gateway.handleDisconnect(real(socket));
  };
  const findMatch = (socket: FakeSocket, body: object = {}) =>
    gateway.handleRequestMatchmaking(real(socket), { username: `Player${socket.id.slice(7)}`, mode: 'ffa', ...body });
  const resume = (socket: FakeSocket, roomId: string, resumeToken?: string) =>
    gateway.handleResume(real(socket), { roomId, resumeToken });
  /** A new guest, or the owner of `token`, in an arena. */
  const enter = async (token?: string, mode = 'ffa') => {
    const socket = connect(token);
    await findMatch(socket, { mode });
    return socket;
  };
  const playerOf = (id: string): Player | null => {
    for (const { roomId } of rooms.getAllRooms()) {
      const player = players.getPlayerFromRoom(roomId, id);
      if (player) return player;
    }
    return null;
  };
  /** Kills `victim` with a blast by `killer`, wherever they stand. */
  const kill = (killer: { id: string; username: string; life?: number }, victim: string) => {
    const target = playerOf(victim)!;
    target.health = 1;
    target.spawnShield = undefined;
    // Straight at the victim: nobody else is in the way.
    combat.resolveExplosion({
      roomId: target.room, caster: killer, center: target.position.clone().add(new Vector3(0, -1.5, 0)), directTargetId: victim,
      server: server as any, players: { [victim]: target },
    });
  };
  const close = () => {
    for (const { roomId } of rooms.getAllRooms()) rooms.removeRoom(roomId);
    fireballs.onModuleDestroy();
    accounts.onApplicationShutdown();
  };
  return {
    accounts, players, rooms, physics, mana, potions, combat, movement, fireballs, stomps, bots, stats, visits, lives, gateway, lobby,
    server, connect, real, drop, findMatch, resume, enter, playerOf, kill, close,
  };
}

export type Arena = ReturnType<typeof arena>;
