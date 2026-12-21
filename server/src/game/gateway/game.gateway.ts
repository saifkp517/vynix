import { isRoomMode, teamForNewcomer, type RoomMode } from '../../../../shared/teams';
import { PotionsService } from '../combat/potions.service';
import { ManaService } from '../combat/mana.service';
import { corsOrigins } from '../../cors-origins';
import {
    ConnectedSocket,
    MessageBody,
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnGatewayInit,
    SubscribeMessage,
    WebSocketGateway,
    WebSocketServer,
} from '@nestjs/websockets';
import { Injectable } from '@nestjs/common';
import { Server } from 'socket.io';
import { Vector3 } from 'three';

import { AccountsService } from '../../accounts/accounts.service';
import { SocketStateService } from '../socket-state/socket-state.service';
import { MatchmakingService } from '../matchmaking/matchmaking.service';
import { RoomsService } from '../rooms/rooms.service';
import { PlayersService } from '../players/players.service';
import { MovementService } from '../movement/movement.service';
import { CombatService } from '../combat/combat.service';
import { FireballService } from '../combat/fireball.service';
import { StompService } from '../combat/stomp.service';
import { PhysicsService } from '../physics/physics.service';
import { BotsService } from '../bots/bots.service';
import { type Player, type PlayerSocket } from '../players/players.types';
import { PresenceService } from '../social/presence.service';
import { StatsService } from '../../stats/stats.service';
import { ReplaysService } from '../../stats/replays.service';
import { MAX_PLAYERS, MIN_PLAYERS_TO_START } from '../rooms/rooms.constants';
import { BOT_FILL_TARGET } from '../bots/bots.constants';
import { DEFAULT_ROLE, isRole } from '../../../../shared/roles';

const QUICK_MATCH_MS = 10 * 60_000;
const RADAR_MS = 1000;

/** What players see of a room (lists, waiting room). Quick matches appear only in the public list. */
export interface RoomInfo {
    roomId: string;
    hostSocketId: string;
    hostName: string;
    visibility: 'public' | 'private';
    durationMs: number;
    status: 'waiting' | 'playing';
    startTime?: number;
    playerCount: number;
    /** Bots among `playerCount`; only quick matches have them. */
    botCount?: number;
    maxPlayers: number;
    mode: RoomMode;
}

interface MovementPayload {
    position: { x: number; y: number; z: number };
    velocity: { x: number; y: number; z: number };
    cameraDirection: { x: number; y: number; z: number };
    roomId: string;
}

interface CastFireballPayload {
    roomId: string;
    origin: { x: number; y: number; z: number };
    direction: { x: number; y: number; z: number };
    // Client-generated id, echoed in 'fireballSpawned' so the caster can match
    // their predicted fireball to the authoritative one.
    clientId?: string;
}

@Injectable()
@WebSocketGateway({
    cors: {
        origin: corsOrigins,
        credentials: true,
    },
})
export class GameGateway
    implements OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit {
    @WebSocketServer()
    server: Server;

    constructor(
        private readonly socketState: SocketStateService,
        private readonly matchmakingService: MatchmakingService,
        private readonly roomsService: RoomsService,
        private readonly playersService: PlayersService,
        private readonly movementService: MovementService,
        private readonly combatService: CombatService,
        private readonly fireballService: FireballService,
        private readonly stompService: StompService,
        private readonly potionsService: PotionsService,
        private readonly manaService: ManaService,
        private readonly physicsService: PhysicsService,
        private readonly botsService: BotsService,
        private readonly accountsService: AccountsService,
        private readonly presence: PresenceService,
        private readonly stats: StatsService,
        private readonly replays: ReplaysService,
    ) {}

    // Rooms whose match is running. Until then moves, casts and shields are ignored.
    private readonly started = new Set<string>();

    afterInit() {
        this.stats.watch(this.server);
        this.replays.watch(this.server);
        setInterval(() => this.sendRadars(), RADAR_MS).unref();
        // Room numbers are reused, so nothing may outlive its room.
        this.roomsService.onRemoved((roomId) => this.clearRoom(roomId));

        // Redis room/player state outlives the process (no TTL), but Socket.IO
        // connections don't survive a server restart. Anything left over from
        // before boot is a ghost — sweep it before accepting new connections.
        void this.roomsService.exclusive(() => this.reconcileGhostPlayers());
    }

    private sendRadars(): void {
        for (const roomId of this.started) {
            this.movementService
                .sendRadar(this.server, roomId)
                .catch((err) => console.error(`[Gateway] Radar for room ${roomId} failed:`, err));
        }
    }

    private async reconcileGhostPlayers(): Promise<void> {
        try {
            const rooms = await this.roomsService.getAllRooms();

            for (const { roomId } of rooms) {
                const players = await this.playersService.getAllPlayersFromRoom(roomId);
                const meta = await this.roomsService.getMeta(roomId);
                const socketIds = Object.keys(players);
                let remaining = socketIds.length;

                for (const socketId of socketIds) {
                    if (!this.server.sockets.sockets.has(socketId)) {
                        if (meta?.startTime) this.saveResult(meta.matchId, players[socketId], false);
                        await this.playersService.deletePlayer(roomId, socketId);
                        this.physicsService.removeFromGrid(socketId);
                        remaining--;
                        console.log(
                            `[Gateway] Reaped ghost player ${socketId} from room ${roomId}`,
                        );
                    }
                }

                if (remaining === 0) {
                    await this.roomsService.removeRoom(roomId);
                    console.log(`[Gateway] Removed empty room ${roomId} during ghost sweep`);
                }
            }
        } catch (err) {
            console.error('[Gateway] Ghost player reconciliation failed:', err);
        }
    }

    // Accounts are optional: anyone can connect, and inside a match a player is
    // identified by their socket id. Who they are is settled here, from the token
    // sent on connect: the client reconnects when it logs in or out. Guests can
    // still pick a callsign when they join something (setGuestName).
    handleConnection(socket: PlayerSocket) {
        const account = this.accountsService.accountFor(socket.handshake.auth?.token);
        socket.accountId = account?.id;
        socket.username = account?.username ?? `Guest_${socket.id.slice(0, 6)}`;
        this.socketState.add(socket);
        this.presence.add(socket);

        console.log(
            `[Gateway] Connected: ${socket.id} (${this.socketState.count()} total)`,
        );
    }

    handleDisconnect(socket: PlayerSocket) {
        this.socketState.remove(socket.id);
        this.presence.remove(socket);
        this.forgetInMatch(socket.id);
        void this.matchmakingService.removeFromWaitPool(socket.id);

        this.roomsService
            .exclusive(() => this.leaveCurrentRoom(socket))
            .catch((err) => {
                console.error(`[Gateway] Failed to clean up player ${socket.id}:`, err);
            });

        this.server.emit('playerDisconnected', socket.id, socket.username);

        console.log(
            `[Gateway] Disconnected: ${socket.id} (${this.socketState.count()} total)`,
        );
    }

    private forgetInMatch(socketId: string): void {
        this.physicsService.removeFromGrid(socketId);
        this.fireballService.forgetCaster(socketId);
        this.stompService.forgetPlayer(socketId);
        this.combatService.forgetPlayer(socketId, this.server);
        this.potionsService.forgetPlayer(socketId, this.server);
        this.manaService.forgetPlayer(socketId);
    }

    // A room left with only bots in it burns CPU (bot tick loop) and network
    // (broadcasting bot movement/combat to nobody) for no reason — tear it
    // down, bots included, the moment the last real player leaves.
    private async reapIfNoRealPlayersLeft(roomId: string): Promise<boolean> {
        const remaining = await this.playersService.getAllPlayersFromRoom(roomId);
        if (Object.values(remaining).some((p) => !p.isBot)) return false;

        await this.botsService.destroyRoom(roomId);
        await this.roomsService.removeRoom(roomId);
        console.log(`[Gateway] Room ${roomId} had no real players left — reaped room and its bots`);
        return true;
    }

    // ─────────────────────── DEBUG ───────────────────────

    @SubscribeMessage('debug:connections')
    handleDebugConnections(
        @ConnectedSocket() socket: PlayerSocket,
    ) {
        socket.emit('debug:connections', {
            count: this.socketState.count(),
        });
    }

    @SubscribeMessage('ping-check')
    handlePing(
        @ConnectedSocket() socket: PlayerSocket,
        @MessageBody() body: number | { t: number; rtt?: number },
    ) {
        // New clients send { t, rtt } (their last measured round trip); old
        // ones send just the timestamp. The rtt only sizes the shot rewind,
        // and it is clamped there, so a lying client gains little.
        const clientTime = typeof body === 'number' ? body : body?.t;
        if (typeof body === 'object' && body && Number.isFinite(body.rtt)) {
            socket.rttMs = Math.max(0, Math.min(1000, Number(body.rtt)));
        }
        socket.emit('pong-check', clientTime);
    }

    // The game page asks once it is listening: the potion boxes and active effects
    // (the room-start broadcast can arrive before the page mounts).
    @SubscribeMessage('requestPotions')
    async handleRequestPotions(@ConnectedSocket() socket: PlayerSocket) {
        const roomId = this.matchOf(socket);
        if (!roomId) return;
        this.potionsService.startRoom(roomId, this.server); // no-op once running
        this.manaService.startRoom(roomId, this.server);
        const roomPlayers = await this.playersService.getAllPlayersFromRoom(roomId);
        socket.emit('potionsSnapshot', this.potionsService.snapshotFor(roomId, Object.keys(roomPlayers)));
        for (const orb of this.manaService.orbsIn(roomId)) socket.emit('orbLevel', orb);
    }

    // ─────────────────────── MATCHMAKING ───────────────────────

    // Sent just before any request that joins a room. It takes effect on joining,
    // so nobody changes role in the middle of a match.
    @SubscribeMessage('setRole')
    handleSetRole(@ConnectedSocket() socket: PlayerSocket, @MessageBody() role: unknown) {
        if (isRole(role)) socket.role = role;
    }

    @SubscribeMessage('requestMatchmaking')
    async handleRequestMatchmaking(
        @ConnectedSocket() socket: PlayerSocket,
        // Just the callsign from pages loaded before quick matches had modes.
        @MessageBody() body: string | { username?: unknown; mode?: unknown },
    ) {
        const { username, mode } = typeof body === 'object' && body ? body : { username: body, mode: 'ffa' };
        const nameError = this.setGuestName(socket, username);
        if (nameError) {
            socket.emit('matchmakingRejected', { message: nameError });
            return;
        }

        socket.emit('searchingForMatch');
        await this.roomsService.exclusive(() => this.findQuickMatch(socket, isRoomMode(mode) ? mode : 'ffa'));
    }

    private async findQuickMatch(socket: PlayerSocket, mode: RoomMode): Promise<void> {
        await this.leaveCurrentRoom(socket);
        if (!socket.connected) return;

        // Path A: an active room with space exists — join it directly
        const existingRoomId = await this.roomsService.findAvailableRoom(mode);

        if (existingRoomId) {
            await this.joinSocketToRoom(socket, existingRoomId);
            return;
        }

        // Path B: no room available — enter the wait pool
        const poolCount = await this.matchmakingService.addToWaitPool(socket.id, mode);
        this.server.emit('playerPoolCount', poolCount);

        if (poolCount < MIN_PLAYERS_TO_START) {
            socket.emit('waitingForPlayers', { count: poolCount });
            return;
        }

        // Enough players — create a new room and drain the pool into it
        const roomId = await this.roomsService.createRoom(mode);
        const socketIds = await this.matchmakingService.drainPool(mode);

        for (const socketId of socketIds) {
            const playerSocket = this.server.sockets.sockets.get(
                socketId,
            ) as PlayerSocket | undefined;

            // Skip stale socket IDs left in Redis across server restarts (KU-06)
            if (!playerSocket) continue;

            await this.joinSocketToRoom(playerSocket, roomId);
        }

        if (mode === 'teams') this.botsService.fillTeams(roomId, this.server);
        else await this.botsService.fillRoom(roomId, BOT_FILL_TARGET, this.server);
        await this.startMatch(roomId, QUICK_MATCH_MS);
    }

    @SubscribeMessage('cancelMatchmaking')
    async handleCancelMatchmaking(
        @ConnectedSocket() socket: PlayerSocket,
    ) {
        await this.matchmakingService.removeFromWaitPool(socket.id);
        // The room may already have been assigned.
        await this.roomsService.exclusive(() => this.leaveCurrentRoom(socket));
        socket.emit('cancelledMatchmaking');
    }

    // ─────────────────────── MOVEMENT ───────────────────────

    // NOTE: the client must emit a single object payload:
    //   socket.emit('updatePositionAndCamera', { position, velocity, cameraDirection, roomId })
    // The legacy server used multiple positional args which NestJS @MessageBody cannot receive.
    @SubscribeMessage('updatePositionAndCamera')
    async handleUpdatePositionAndCamera(
        @ConnectedSocket() socket: PlayerSocket,
        @MessageBody() payload: MovementPayload,
    ) {
        const roomId = this.matchOf(socket, payload?.roomId);
        if (!roomId || !socket.connected) return; // a move read just after they quit
        const { position, velocity, cameraDirection } = payload;

        if (!position || !velocity || !cameraDirection) {
            console.log(
                `[Movement] Dropped malformed payload from ${socket.id}:`,
                payload,
            );
            return;
        }

        const pos = new Vector3(position.x, position.y, position.z);
        const vel = new Vector3(velocity.x, velocity.y, velocity.z);
        const cam = new Vector3(cameraDirection.x, cameraDirection.y, cameraDirection.z);

        await this.movementService.move(
            this.server,
            roomId,
            { id: socket.id, username: socket.username },
            pos,
            vel,
            cam,
        );
    }

    // ─────────────────────── COMBAT ───────────────────────

    // The fireball cooldown, the dead/shielded check and the origin sanity
    // check all live in FireballService: a modified client gains nothing by
    // skipping its own cooldown.
    @SubscribeMessage('castFireball')
    async handleCastFireball(
        @ConnectedSocket() socket: PlayerSocket,
        @MessageBody() payload: CastFireballPayload,
    ) {
        if (!this.matchOf(socket, payload?.roomId)) return;
        await this.fireballService.castFireball(
            { id: socket.id, username: socket.username, rttMs: socket.rttMs },
            payload,
            this.server,
        );
    }

    // A stomper's slam begins: how far it drops from here multiplies its damage.
    @SubscribeMessage('slam')
    handleSlam(@ConnectedSocket() socket: PlayerSocket, @MessageBody() payload: { roomId: string }) {
        if (this.matchOf(socket, payload?.roomId)) this.stompService.startSlam(socket.id);
    }

    // A stomper's slam landed. Role, cooldown, mana and position are StompService's to check.
    @SubscribeMessage('stomp')
    async handleStomp(
        @ConnectedSocket() socket: PlayerSocket,
        @MessageBody() payload: { roomId: string },
    ) {
        const roomId = this.matchOf(socket, payload?.roomId);
        if (!roomId) return;
        await this.stompService.stomp(roomId, { id: socket.id, username: socket.username }, this.server);
    }

    @SubscribeMessage('setShield')
    async handleSetShield(
        @ConnectedSocket() socket: PlayerSocket,
        @MessageBody() payload: { roomId: string; up: boolean },
    ) {
        const roomId = this.matchOf(socket, payload?.roomId);
        if (!roomId) return;
        await this.combatService.setShield(
            roomId,
            socket.id,
            payload.up === true,
            this.server,
        );
    }

    // ─────────────────────── MISC ───────────────────────

    @SubscribeMessage('playerWalking')
    handlePlayerWalking(
        @ConnectedSocket() socket: PlayerSocket,
        @MessageBody() payload: { userId: string },
    ) {
        socket.broadcast.emit('playerWalking', { userId: payload.userId });
    }

    @SubscribeMessage('playerStopped')
    handlePlayerStopped(
        @ConnectedSocket() socket: PlayerSocket,
        @MessageBody() payload: { userId: string },
    ) {
        socket.broadcast.emit('playerStopped', { userId: payload.userId });
    }

    // ─────────────────────── HELPERS ───────────────────────

    /**
     * The running match this socket is in, or null. The room always comes from
     * the socket's membership; `claimed` is the room a message says it is for,
     * so one left over from an earlier room is dropped.
     */
    private matchOf(socket: PlayerSocket, claimed?: unknown): string | null {
        const roomId = socket.data?.roomId as string | undefined;
        if (!roomId || !this.started.has(roomId)) return null;
        return claimed === undefined || claimed === roomId ? roomId : null;
    }

    /** Takes a guest's callsign; returns why it can't be used, if so. Accounts keep their username. */
    setGuestName(socket: PlayerSocket, name: unknown): string | null {
        if (socket.accountId || typeof name !== 'string' || !name.trim()) return null;
        const callsign = name.trim();
        if (this.accountsService.isRegistered(callsign)) {
            return 'That callsign belongs to an account. Log in or pick another.';
        }
        socket.username = callsign;
        return null;
    }

    // Copies a logged-in player's match stats from Redis to their account.
    private saveResult(matchId: string, player: Player | null, finished: boolean): void {
        if (!player?.accountId) return; // guests and bots aren't saved
        this.accountsService.saveMatchResult({
            matchId,
            socketId: player.socketId,
            accountId: player.accountId,
            kills: player.kills,
            deaths: player.deaths,
            assists: player.assists ?? 0,
            score: player.score ?? 0,
            finished,
        });
    }

    /** Starts the match clock and everything that ticks during a match. Call inside `exclusive`. */
    async startMatch(roomId: string, durationMs: number): Promise<void> {
        const startTime = Date.now();
        await this.roomsService.setRoomStart(roomId, startTime, durationMs);
        const inTeams = (await this.roomsService.getMeta(roomId))?.mode === 'teams';
        if (inTeams) await this.placeTeams(roomId);
        // Before anything below sends its first event.
        await this.replays.matchStarted(roomId, startTime, durationMs, async () => {
            const meta = await this.roomsService.getMeta(roomId);
            const players = await this.playersService.getAllPlayersFromRoom(roomId);
            return meta && {
                matchId: meta.matchId,
                kind: meta.kind,
                players: Object.entries(players).map(([id, p]) => ({ ...p, id })),
            };
        });
        this.started.add(roomId);
        this.combatService.startRegen(roomId, this.server);
        this.potionsService.startRoom(roomId, this.server);
        this.manaService.startRoom(roomId, this.server);
        if (inTeams) this.combatService.startTeams(roomId, this.server);
        this.server.to(roomId).emit('gameStarted', { startTime, duration: durationMs });
        await this.stats.matchStarted(roomId, durationMs, this.socketsIn(roomId), () => this.roomsService.getMeta(roomId));
        this.notifyFriendsOf(roomId);

        this.roomsService.scheduleEnd(roomId, async () => {
            this.stats.timeIsUp(roomId);
            // A problem saving must not stop the match from ending.
            try {
                const meta = await this.roomsService.getMeta(roomId);
                const players = await this.playersService.getAllPlayersFromRoom(roomId);
                if (meta) {
                    for (const player of Object.values(players)) this.saveResult(meta.matchId, player, true);
                }
            } catch (err) {
                console.error(`[Gateway] Could not save results for room ${roomId}:`, err);
            }
            // With the final totals: the client disconnects right after this.
            this.server.to(roomId).emit('gameOver', { teamScores: this.combatService.teamScoresOf(roomId) });
        }, durationMs);
    }

    /**
     * Stands each team on its own side of the map. Players got a place when they
     * joined the waiting room, but teams are only final now.
     */
    private async placeTeams(roomId: string): Promise<void> {
        const players = Object.entries(await this.playersService.getAllPlayersFromRoom(roomId));
        const places = this.physicsService.teamStartPositions(players.map(([, p]) => p.team ?? 'blue'));
        await Promise.all(
            players.map(async ([id], i) => {
                await this.playersService.updatePlayerInRoom(roomId, id, { position: places[i] });
                this.physicsService.updatePlayerCell(roomId, id, places[i]);
                this.server.to(id).emit('spawnPoint', places[i]);
            }),
        );
    }

    /** Tells everyone in a waiting room why it closed. The caller removes the room. */
    async closeRoom(roomId: string, message: string): Promise<void> {
        this.server.to(roomId).emit('roomClosed', { message });
    }

    /** Runs whenever a room is removed: empties it and drops all state kept under its number. */
    private clearRoom(roomId: string): void {
        this.started.delete(roomId);
        this.stats.matchEnded(roomId);
        this.replays.matchEnded(roomId);
        this.botsService.stopRoom(roomId);
        this.combatService.stopRoom(roomId);
        this.fireballService.stopRoom(roomId);
        this.potionsService.stopRoom(roomId);
        this.manaService.stopRoom(roomId);
        this.physicsService.clearRoom(roomId);
        const sockets = this.socketsIn(roomId);
        this.server.in(roomId).socketsLeave(roomId);
        for (const socket of sockets) {
            socket.data.roomId = undefined;
            this.presence.statusChanged(socket.accountId);
        }
    }

    private socketsIn(roomId: string): PlayerSocket[] {
        return [...(this.server.sockets.adapter.rooms.get(roomId) ?? [])]
            .map((id) => this.server.sockets.sockets.get(id) as PlayerSocket | undefined)
            .filter((s): s is PlayerSocket => !!s);
    }

    private notifyFriendsOf(roomId: string): void {
        for (const socket of this.socketsIn(roomId)) this.presence.statusChanged(socket.accountId);
    }

    /** A player-made room as players see it; null for quick matches and closed rooms. */
    async describeRoom(roomId: string): Promise<RoomInfo | null> {
        const meta = await this.roomsService.getMeta(roomId);
        if (meta?.kind !== 'custom') return null;
        const players = await this.playersService.getAllPlayersFromRoom(roomId);
        return {
            roomId,
            hostSocketId: meta.hostSocketId ?? '',
            hostName: meta.hostName ?? '',
            visibility: meta.visibility!,
            durationMs: meta.durationMs!,
            status: meta.startTime ? 'playing' : 'waiting',
            startTime: meta.startTime,
            playerCount: Object.keys(players).length,
            maxPlayers: MAX_PLAYERS,
            mode: meta.mode,
        };
    }

    /** The room among `roomIds` that this account hosts, if any. */
    async hostedRoom(accountId: number, roomIds: string[]): Promise<RoomInfo | null> {
        for (const roomId of roomIds) {
            if ((await this.roomsService.getMeta(roomId))?.hostAccountId === accountId) {
                return this.describeRoom(roomId);
            }
        }
        return null;
    }

    /**
     * Takes a socket out of its room, if it is in one: saves a running match's
     * result, tells the others, hands over the host role, and removes the room
     * when no real players are left. Call inside `exclusive`.
     */
    async leaveCurrentRoom(socket: PlayerSocket): Promise<void> {
        const roomId = socket.data?.roomId as string | undefined;
        if (!roomId) return;
        socket.data.roomId = undefined;
        this.stats.playerLeft(roomId, socket);
        await socket.leave(roomId);
        this.forgetInMatch(socket.id);

        const meta = await this.roomsService.getMeta(roomId);
        if (meta?.startTime) {
            try {
                this.saveResult(
                    meta.matchId,
                    await this.playersService.getPlayerFromRoom(roomId, socket.id),
                    false,
                );
            } catch (err) {
                console.error(`[Gateway] Could not read ${socket.id}'s result:`, err);
            }
        }
        await this.playersService.deletePlayer(roomId, socket.id);
        this.server.to(roomId).emit('playerLeft', { id: socket.id });
        this.server.to(roomId).emit('roomNotice', { name: socket.username, joined: false });
        // Match pages listen for this one; a real disconnect sends it to everyone.
        if (socket.connected) {
            this.server.to(roomId).emit('playerDisconnected', socket.id, socket.username);
        }

        if (await this.reapIfNoRealPlayersLeft(roomId)) {
            // nothing left to hand over
        } else if (meta?.kind === 'quick' && meta.mode === 'teams') {
            void this.botsService.balanceTeams(roomId, this.server);
        } else if (meta?.kind === 'custom' && meta.hostSocketId === socket.id) {
            await this.replaceHost(roomId, !!meta.startTime);
        }
        this.presence.statusChanged(socket.accountId);
    }

    // The logged-in player who has been in the room longest takes over. With only
    // guests left, a waiting room closes and a running match plays on hostless.
    private async replaceHost(roomId: string, playing: boolean): Promise<void> {
        const [next] = this.socketsIn(roomId)
            .filter((s) => s.accountId)
            .sort((a, b) => a.data.joinedAt - b.data.joinedAt);

        if (!next && !playing) {
            await this.closeRoom(roomId, 'The host left, so the room closed.');
            await this.roomsService.removeRoom(roomId);
            return;
        }
        await this.roomsService.setHost(roomId, next?.accountId ?? 0, next?.id ?? '', next?.username ?? '');
        this.server.to(roomId).emit('roomUpdated', { room: await this.describeRoom(roomId) });
        this.presence.statusChanged(next?.accountId);
    }

    /**
     * Enrolls a socket into a room: persists Redis state, joins socket.io room, emits all
     * required events to the joining player and existing room members. Call inside `exclusive`.
     */
    async joinSocketToRoom(
        socket: PlayerSocket,
        roomId: string,
    ): Promise<void> {
        await this.matchmakingService.removeFromWaitPool(socket.id);
        const meta = await this.roomsService.getMeta(roomId);
        // Bots don't count: they make room, or fill in, to keep the sides even.
        const team =
            meta?.mode === 'teams'
                ? teamForNewcomer(
                      Object.values(await this.playersService.getAllPlayersFromRoom(roomId)).filter((p) => !p.isBot),
                      this.combatService.teamScoresOf(roomId),
                  )
                : undefined;
        const { spawnPoint } = await this.matchmakingService.enrollPlayer(
            socket.id,
            socket.username,
            roomId,
            socket.accountId,
            socket.role,
            team,
        );

        socket.join(roomId);
        socket.data.roomId = roomId; // the only record of which room this socket is in
        socket.data.joinedAt = Date.now();
        this.stats.playerJoined(roomId, socket);

        socket.emit('spawnPoint', spawnPoint);
        // `room` only for player-made rooms, which show a waiting room instead of filling up.
        socket.emit('roomAssigned', { roomId, room: (await this.describeRoom(roomId)) ?? undefined });

        const roomStart = await this.roomsService.getRoomStart(roomId);
        if (roomStart) socket.emit('gameStarted', roomStart);
        const teamScores = this.combatService.teamScoresOf(roomId);
        if (teamScores) socket.emit('teamScores', teamScores);

        const roomPlayers =
            await this.playersService.getAllPlayersFromRoom(roomId);
        // Account ids stay on the server; undefined fields aren't sent.
        for (const player of Object.values(roomPlayers)) player.accountId = undefined;
        socket.emit('roomSnapshot', { roomPlayers });
        // Potion boxes and active potion effects in the room.
        socket.emit('potionsSnapshot', this.potionsService.snapshotFor(roomId, Object.keys(roomPlayers)));
        // Streak levels of players already in the room (rune rings, fireball colours).
        for (const l of this.combatService.levelsFor(Object.keys(roomPlayers))) {
            socket.emit('playerLevel', { ...l, username: roomPlayers[l.id]?.username ?? '' });
        }
        // Who is king and who is healing right now (the broadcasts happened before this socket joined).
        socket.emit('kingChanged', this.combatService.kingOf(roomId) ?? { id: null });
        for (const id of this.combatService.healingIn(roomId)) socket.emit('playerRegen', { id, on: true });

        // BUG-09 fix: broadcast actual spawn position, not Vector3(0,0,0)
        socket.to(roomId).emit('playerJoined', {
            id: socket.id,
            username: socket.username,
            role: socket.role ?? DEFAULT_ROLE,
            team,
            position: spawnPoint,
            velocity: new Vector3(0, 0, 0),
            health: 100,
            kills: 0,
            deaths: 0,
            isDead: false,
        });
        if (team) void this.botsService.balanceTeams(roomId, this.server);
        // Shown on screen. Separate from playerJoined, which bots send too.
        socket.to(roomId).emit('roomNotice', { name: socket.username, joined: true });
        this.presence.statusChanged(socket.accountId);
    }
}
