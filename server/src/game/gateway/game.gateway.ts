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

import { SocketStateService } from '../socket-state/socket-state.service';
import { MatchmakingService } from '../matchmaking/matchmaking.service';
import { RoomsService } from '../rooms/rooms.service';
import { PlayersService } from '../players/players.service';
import { MovementService } from '../movement/movement.service';
import { CombatService } from '../combat/combat.service';
import { PhysicsService } from '../physics/physics.service';
import { BotsService } from '../bots/bots.service';
import { type PlayerSocket, type ShootObject } from '../players/players.types';
import { MIN_PLAYERS_TO_START } from '../rooms/rooms.constants';
import { BOT_FILL_TARGET } from '../bots/bots.constants';

const GUN_MAX_AMMO = 30;
const GUN_RELOAD_MS = 2000;
const GUN_RELOAD_SLACK_MS = 300; // network jitter between 'reload' and the next shot
const GUN_FIRE_INTERVAL_MS = 120;
const GUN_BURST = 3;

interface MovementPayload {
    position: { x: number; y: number; z: number };
    velocity: { x: number; y: number; z: number };
    cameraDirection: { x: number; y: number; z: number };
    roomId: string;
}

interface ShootPayload {
    userId: string;
    shootObject: ShootObject;
    roomId: string;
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
        private readonly physicsService: PhysicsService,
        private readonly botsService: BotsService,
    ) {}

    afterInit() {
        // Redis room/player state outlives the process (no TTL), but Socket.IO
        // connections don't survive a server restart. Anything left over from
        // before boot is a ghost — sweep it before accepting new connections.
        void this.reconcileGhostPlayers();
    }

    private async reconcileGhostPlayers(): Promise<void> {
        try {
            const rooms = await this.roomsService.getAllRooms();

            for (const { roomId } of rooms) {
                const players = await this.playersService.getAllPlayersFromRoom(roomId);
                const socketIds = Object.keys(players);
                let remaining = socketIds.length;

                for (const socketId of socketIds) {
                    if (!this.server.sockets.sockets.has(socketId)) {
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

    // No accounts: anyone can connect. A player is identified by their socket id,
    // and their name is the callsign sent with `requestMatchmaking` — this default
    // only shows if they send none.
    handleConnection(socket: PlayerSocket) {
        socket.username = `Guest_${socket.id.slice(0, 6)}`;
        this.socketState.add(socket);

        console.log(
            `[Gateway] Connected: ${socket.id} (${this.socketState.count()} total)`,
        );
    }

    handleDisconnect(socket: PlayerSocket) {
        this.socketState.remove(socket.id);
        this.physicsService.removeFromGrid(socket.id);
        void this.matchmakingService.removeFromWaitPool(socket.id);

        const roomId = socket.data?.roomId as string | undefined;
        if (roomId) {
            void this.playersService
                .deletePlayer(roomId, socket.id)
                .then(async () => {
                    this.server
                        .to(roomId)
                        .emit('playerLeft', { id: socket.id });

                    await this.reapIfNoRealPlayersLeft(roomId);
                })
                .catch((err) => {
                    console.error(
                        `[Gateway] Failed to clean up player ${socket.id} from room ${roomId}:`,
                        err,
                    );
                });
        }

        this.server.emit('playerDisconnected', socket.id, socket.username);

        console.log(
            `[Gateway] Disconnected: ${socket.id} (${this.socketState.count()} total)`,
        );
    }

    // A room left with only bots in it burns CPU (bot tick loop) and network
    // (broadcasting bot movement/combat to nobody) for no reason — tear it
    // down, bots included, the moment the last real player leaves.
    private async reapIfNoRealPlayersLeft(roomId: string): Promise<void> {
        const remaining = await this.playersService.getAllPlayersFromRoom(roomId);
        const entries = Object.values(remaining);
        if (entries.length === 0) return; // already-empty rooms are handled by tickRoom/ghost sweep

        const hasRealPlayer = entries.some((p) => !p.isBot);
        if (hasRealPlayer) return;

        await this.botsService.destroyRoom(roomId);
        await this.roomsService.removeRoom(roomId);
        console.log(`[Gateway] Room ${roomId} had no real players left — reaped room and its bots`);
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

    // ─────────────────────── MATCHMAKING ───────────────────────

    @SubscribeMessage('requestMatchmaking')
    async handleRequestMatchmaking(
        @ConnectedSocket() socket: PlayerSocket,
        @MessageBody() username: string,
    ) {
        if (username?.trim()) socket.username = username.trim();

        socket.emit('searchingForMatch');

        // Path A: an active room with space exists — join it directly
        const existingRoomId = await this.roomsService.findAvailableRoom();

        if (existingRoomId) {
            await this.joinSocketToRoom(socket, existingRoomId);
            return;
        }

        // Path B: no room available — enter the wait pool
        const poolCount = await this.matchmakingService.addToWaitPool(socket.id);
        this.server.emit('playerPoolCount', poolCount);

        if (poolCount < MIN_PLAYERS_TO_START) {
            socket.emit('waitingForPlayers', { count: poolCount });
            return;
        }

        // Enough players — create a new room and drain the pool into it
        const roomId = await this.roomsService.createRoom();
        const socketIds = await this.matchmakingService.drainPool();

        for (const socketId of socketIds) {
            const playerSocket = this.server.sockets.sockets.get(
                socketId,
            ) as PlayerSocket | undefined;

            // Skip stale socket IDs left in Redis across server restarts (KU-06)
            if (!playerSocket) continue;

            await this.joinSocketToRoom(playerSocket, roomId);
        }

        await this.botsService.fillRoom(roomId, BOT_FILL_TARGET, this.server);
        this.combatService.startRegen(roomId, this.server);

        const gameDurationMs = 10 * 60_000;
        const startTime = Date.now();
        await this.roomsService.setRoomStart(roomId, startTime, gameDurationMs);
        this.server.to(roomId).emit('gameStarted', { startTime, duration: gameDurationMs });

        this.roomsService.scheduleGameEnd(roomId, async (expiredRoomId) => {
            this.botsService.stopRoom(expiredRoomId);
            this.combatService.stopRegen(expiredRoomId);
            this.server.to(expiredRoomId).emit('gameOver');
        }, gameDurationMs);
    }

    @SubscribeMessage('cancelMatchmaking')
    async handleCancelMatchmaking(
        @ConnectedSocket() socket: PlayerSocket,
    ) {
        await this.matchmakingService.removeFromWaitPool(socket.id);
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
        const { position, velocity, cameraDirection, roomId } = payload;

        if (!position || !velocity || !cameraDirection || !roomId) {
            console.log(
                `[Movement] Dropped malformed payload from ${socket.id}:`,
                payload,
            );
            return;
        }

        const pos = new Vector3(position.x, position.y, position.z);
        const vel = new Vector3(velocity.x, velocity.y, velocity.z);
        const cam = new Vector3(cameraDirection.x, cameraDirection.y, cameraDirection.z);

        const { nearbySocketIds } = await this.movementService.process(
            socket.id,
            roomId,
            pos,
            vel,
            cam,
        );

        for (const id of nearbySocketIds) {
            this.server.to(id).emit('playerMoved', {
                id: socket.id,
                username: socket.username,
                position: pos,
                velocity: vel,
                cameraDirection: cam,
            });
        }
    }

    // ─────────────────────── COMBAT ───────────────────────

    @SubscribeMessage('shoot')
    async handleShoot(
        @ConnectedSocket() socket: PlayerSocket,
        @MessageBody() payload: ShootPayload,
    ) {
        // The client enforces fire rate and ammo too, but only this check
        // stops a modified client from firing faster or without reloading.
        if (!this.allowShot(socket)) return;
        await this.combatService.handleShoot(
            { id: socket.id, username: socket.username, rttMs: socket.rttMs },
            payload.roomId,
            payload.shootObject,
            this.server,
        );
    }

    @SubscribeMessage('reload')
    handleReload(@ConnectedSocket() socket: PlayerSocket) {
        const gun = this.gunState(socket);
        if (gun.reloadDoneAt || gun.ammo >= GUN_MAX_AMMO) return;
        gun.reloadDoneAt = Date.now() + GUN_RELOAD_MS - GUN_RELOAD_SLACK_MS;
    }

    // Mirrors Gun.tsx: 30 rounds, 2 s reload, one shot per 120 ms. Starts empty
    // like the client (its first trigger pull reloads).
    private gunState(socket: PlayerSocket) {
        if (!socket.gun) {
            socket.gun = { ammo: 0, reloadDoneAt: 0, tokens: GUN_BURST, lastRefill: Date.now() };
        }
        return socket.gun;
    }

    private allowShot(socket: PlayerSocket): boolean {
        const gun = this.gunState(socket);
        const now = Date.now();
        if (gun.reloadDoneAt) {
            if (now < gun.reloadDoneAt) return false;
            gun.ammo = GUN_MAX_AMMO;
            gun.reloadDoneAt = 0;
        }
        if (gun.ammo <= 0) return false;
        // Token bucket: one token per fire interval, a small burst allowed so
        // packets bunched up by network jitter aren't dropped.
        gun.tokens = Math.min(GUN_BURST, gun.tokens + (now - gun.lastRefill) / GUN_FIRE_INTERVAL_MS);
        gun.lastRefill = now;
        if (gun.tokens < 1) return false;
        gun.tokens -= 1;
        gun.ammo -= 1;
        return true;
    }

    @SubscribeMessage('setShield')
    async handleSetShield(
        @ConnectedSocket() socket: PlayerSocket,
        @MessageBody() payload: { roomId: string; up: boolean },
    ) {
        await this.combatService.setShield(
            payload.roomId,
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

    @SubscribeMessage('sendMessage')
    handleSendMessage(
        @ConnectedSocket() socket: PlayerSocket,
        @MessageBody() payload: { roomId: string; userId: string; message: string },
    ) {
        this.server
            .to(payload.roomId)
            .emit('receiveMessage', {
                userId: payload.userId,
                message: payload.message,
            });
    }

    // ─────────────────────── HELPERS ───────────────────────

    /**
     * Enrolls a socket into a room: persists Redis state, joins socket.io room, emits all
     * required events to the joining player and existing room members.
     */
    private async joinSocketToRoom(
        socket: PlayerSocket,
        roomId: string,
    ): Promise<void> {
        const { spawnPoint } = await this.matchmakingService.enrollPlayer(
            socket.id,
            socket.username,
            roomId,
        );

        socket.join(roomId);
        socket.data.roomId = roomId; // used by handleDisconnect for targeted cleanup

        socket.emit('spawnPoint', spawnPoint);
        socket.emit('roomAssigned', { roomId });

        const roomStart = await this.roomsService.getRoomStart(roomId);
        if (roomStart) socket.emit('gameStarted', roomStart);

        const roomPlayers =
            await this.playersService.getAllPlayersFromRoom(roomId);
        socket.emit('roomSnapshot', { roomPlayers });

        // BUG-09 fix: broadcast actual spawn position, not Vector3(0,0,0)
        socket.to(roomId).emit('playerJoined', {
            id: socket.id,
            username: socket.username,
            position: spawnPoint,
            velocity: new Vector3(0, 0, 0),
            health: 100,
            kills: 0,
            deaths: 0,
            isDead: false,
        });
    }
}
