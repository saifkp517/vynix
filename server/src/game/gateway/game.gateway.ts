import { isRoomMode, teamForNewcomer, type RoomMode } from '../../../../shared/teams';
import { PotionsService } from '../combat/potions.service';
import { ManaService } from '../combat/mana.service';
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
import { type BeforeApplicationShutdown, Injectable } from '@nestjs/common';
import { Server } from 'socket.io';
import { Vector3 } from 'three';
import { randomUUID } from 'node:crypto';

import { AccountsService } from '../../accounts/accounts.service';
import { gatewayOptions } from './gateway-options';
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
import { LEVEL_LIVES, levelForLives } from '../bots/bots.difficulty';
import { isSpawnShielded, type Player, type PlayerSocket } from '../players/players.types';
import { LEAVE_COMBAT_WINDOW_MS, VISIT_KEPT_MS } from '../visits/visits.constants';
import { type Visit, VisitsService } from '../visits/visits.service';
import { LeaderboardService } from '../../accounts/leaderboard.service';
import { type LifeEnd, type LifeRow, LivesService, type VisitRow } from '../../accounts/lives.service';
import { PresenceService } from '../social/presence.service';
import { StatsService, type StatSocket } from '../../stats/stats.service';
import { ReplaysService, type ReplayStart } from '../../stats/replays.service';
import { IDLE_KICK_MS, MAX_PLAYERS, MAX_SERVER_PLAYERS, SERVER_FULL } from '../rooms/rooms.constants';

const RADAR_MS = 1000;
/** This run of the server. */
const BOOT_ID = randomUUID();
/** How much of a running match a crash can lose. */
const CHECKPOINT_MS = 15_000;

/** What players see of a room (lists, waiting room). Quick matches appear only in the public list. */
export interface RoomInfo {
    roomId: string;
    hostId: string;
    hostName: string;
    visibility: 'public' | 'private';
    status: 'waiting' | 'playing';
    startTime?: number;
    playerCount: number;
    /** Bots among `playerCount`; only quick matches have them. */
    botCount?: number;
    maxPlayers: number;
    mode: RoomMode;
}

/** What a player on their way back is told first; everything else in the arena follows as for a newcomer. */
export interface VisitResumed {
    position: { x: number; y: number; z: number };
    cameraDirection: { x: number; y: number; z: number };
    health: number;
    mana: number;
    isDead: boolean;
    /** While dead: until they respawn. */
    respawnMs: number;
    killerId?: string;
    killerName?: string;
    lastLife?: Player['lastLife'];
}

/** A player as the others may see them. */
const publicPlayer = (player: Player) => ({
    ...player,
    // undefined fields aren't sent
    accountId: undefined,
    level: undefined,
    away: undefined,
    bodyGone: undefined,
    lastFoughtAt: undefined,
    lastActiveAt: undefined,
    spawnShield: undefined, // see 'spawnShield'
});

const statSocket = (socket: PlayerSocket): StatSocket => ({
    id: socket.data.playerId!,
    accountId: socket.accountId,
    conn: socket.conn,
});

interface MovementPayload {
    position: { x: number; y: number; z: number };
    velocity: { x: number; y: number; z: number };
    cameraDirection: { x: number; y: number; z: number };
    /** The player is steering, not just falling or being pushed. */
    moving?: boolean;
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
@WebSocketGateway(gatewayOptions)
export class GameGateway
    implements OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit, BeforeApplicationShutdown {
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
        private readonly visits: VisitsService,
        private readonly lives: LivesService,
        private readonly leaderboard: LeaderboardService,
    ) {}

    // Rooms whose match is running. Until then moves, casts and shields are ignored.
    private readonly started = new Set<string>();

    afterInit() {
        this.stats.watch(this.server);
        this.replays.watch(this.server);
        setInterval(() => this.sendRadars(), RADAR_MS).unref();
        setInterval(() => this.removeIdle(), RADAR_MS).unref();
        // Room numbers are reused, so nothing may outlive its room.
        this.roomsService.onRemoved((roomId) => this.clearRoom(roomId));
        this.combatService.onPush((id, impulse) => this.movementService.expectPush(id, impulse));
        this.combatService.onLifeEnded((roomId, player, by) => {
            this.judgeLife(roomId, player);
            this.saveLives([[roomId, player, by.isBot ? 'bot' : 'player']]);
            this.rate(player);
        });
        setInterval(() => this.checkpoint(), CHECKPOINT_MS).unref();
    }

    /** Works out a logged-in player's level from the lives saved so far. Guests and bots have none. */
    private rate(player: Player): void {
        if (player.accountId === undefined) return;
        player.level = levelForLives(this.lives.latestKills(player.accountId, LEVEL_LIVES));
    }

    /** What the death screen says about a life beyond this visit. Before it is saved, to compare with those before it. */
    private judgeLife(roomId: string, player: Player): void {
        const meta = this.roomsService.getMeta(roomId);
        const visit = this.visits.get(player.playerId);
        const { lastLife } = player;
        if (!lastLife?.score || !visit || meta?.kind !== 'quick') return; // only public arenas count
        if (visit.accountId !== undefined) lastLife.record = lastLife.score > this.lives.allTimeBest(visit.accountId);
        else lastLife.wouldPlace = this.leaderboard.placeFor(meta.mode, lastLife.score) ?? undefined;
    }

    /** Saves every current life and visit so far, so a crash loses at most CHECKPOINT_MS of them. */
    private checkpoint(ending: LifeEnd | null = null): void {
        this.saveLives(
            [...this.started].flatMap((roomId) =>
                Object.values(this.playersService.getEveryoneInRoom(roomId)).map(
                    (player): [string, Player, LifeEnd | null] => [roomId, player, ending],
                ),
            ),
            !!ending,
        );
    }

    /**
     * Saves real players' visits and the life each is in, over what was saved
     * before. `ending`: how that life is ending now, null if it goes on.
     */
    private saveLives(of: [roomId: string, player: Player, ending: LifeEnd | null][], visitEnds = false): void {
        const visits: VisitRow[] = [];
        const lives: LifeRow[] = [];
        for (const [roomId, player, ending] of of) {
            const meta = this.roomsService.getMeta(roomId);
            const visit = this.visits.get(player.playerId);
            if (!meta?.startTime || !visit) continue; // a bot, or still in a waiting room
            visits.push({
                id: visit.id, accountId: visit.accountId, arena: meta.matchId, startedAt: Math.max(visit.joinedAt, meta.startTime),
                kills: player.kills, deaths: player.deaths, assists: player.assists ?? 0,
                bestLife: Math.max(player.bestLife ?? 0, player.score ?? 0), ended: visitEnds,
            });
            // Between a death and the respawn there is no life; the last one was saved as it ended.
            if (player.isDead && ending !== 'player' && ending !== 'bot') continue;
            lives.push({
                visitId: visit.id, life: player.life, mode: meta.mode, custom: meta.kind === 'custom',
                startedAt: Math.max(player.lifeStartedAt ?? 0, meta.startTime), endedAt: Date.now(),
                score: player.score ?? 0, kills: player.lifeKills ?? 0, howEnded: ending,
            });
        }
        this.lives.save(visits, lives);
    }

    /**
     * The server is about to stop (a deploy, Ctrl+C): saves everything that is
     * running and tells the players. Quick, because systemd won't wait for ever.
     */
    beforeApplicationShutdown(): void {
        this.checkpoint('server stopped');
        for (const roomId of this.started) this.stats.matchEnded(roomId);
        this.server.emit('serverRestarting');
    }

    private noteActivity({ roomId, playerId }: { roomId: string; playerId: string }): void {
        const player = this.playersService.getPlayerFromRoom(roomId, playerId);
        if (player) player.lastActiveAt = Date.now();
    }

    /** Takes people who do nothing out of player-made rooms. */
    private removeIdle(now = Date.now()): void {
        for (const roomId of this.started) {
            if (this.roomsService.getMeta(roomId)?.kind !== 'custom') continue;
            for (const [id, player] of Object.entries(this.playersService.getEveryoneInRoom(roomId))) {
                const visit = this.visits.get(id);
                if (!visit?.socket || now - (player.lastActiveAt ?? now) < IDLE_KICK_MS) continue;
                visit.socket.emit('removed', { message: 'You were taken out of the room for doing nothing for 3 minutes.' });
                this.endVisit(visit);
            }
        }
    }

    private sendRadars(): void {
        for (const roomId of this.started) {
            this.movementService.sendRadar(this.server, roomId);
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

        const visit = this.visits.playedBy(socket);
        if (visit) {
            // Nothing to come back to in a waiting room.
            if (this.started.has(visit.roomId)) this.goAway(visit);
            else this.endVisit(visit);
        }

        console.log(
            `[Gateway] Disconnected: ${socket.id} (${this.socketState.count()} total)`,
        );
    }

    private forgetInMatch(playerId: string): void {
        this.physicsService.removeFromGrid(playerId);
        this.fireballService.forgetCaster(playerId);
        this.stompService.forgetPlayer(playerId);
        this.combatService.forgetPlayer(playerId, this.server);
        this.potionsService.forgetPlayer(playerId, this.server);
        this.manaService.forgetPlayer(playerId);
        this.movementService.forgetPlayer(playerId);
    }

    // A room left with only bots in it burns CPU (bot tick loop) and network
    // (broadcasting bot movement/combat to nobody) for no reason — tear it
    // down, bots included, the moment the last real player leaves.
    private reapIfNoRealPlayersLeft(roomId: string): boolean {
        // Those who dropped and may return count too.
        const remaining = this.playersService.getEveryoneInRoom(roomId);
        if (Object.values(remaining).some((p) => !p.isBot)) return false;

        this.botsService.destroyRoom(roomId);
        this.roomsService.removeRoom(roomId);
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
    handleRequestPotions(@ConnectedSocket() socket: PlayerSocket) {
        const roomId = this.matchOf(socket)?.roomId;
        if (!roomId) return;
        this.potionsService.startRoom(roomId, this.server); // no-op once running
        this.manaService.startRoom(roomId, this.server);
        const roomPlayers = this.playersService.getAllPlayersFromRoom(roomId);
        socket.emit('potionsSnapshot', this.potionsService.snapshotFor(roomId, Object.keys(roomPlayers)));
        for (const orb of this.manaService.orbsIn(roomId)) socket.emit('orbLevel', orb);
    }

    // ─────────────────────── MATCHMAKING ───────────────────────

    @SubscribeMessage('requestMatchmaking')
    async handleRequestMatchmaking(
        @ConnectedSocket() socket: PlayerSocket,
        // Just the callsign from pages loaded before quick matches had modes.
        @MessageBody() body: string | { username?: unknown; mode?: unknown; resumeToken?: unknown },
    ) {
        const { username, mode, resumeToken } =
            typeof body === 'object' && body ? body : { username: body, mode: 'ffa', resumeToken: undefined };
        const nameError = this.setGuestName(socket, username);
        if (nameError) {
            socket.emit('matchmakingRejected', { message: nameError });
            return;
        }

        socket.emit('searchingForMatch');
        await this.roomsService.exclusive(() => this.findQuickMatch(socket, isRoomMode(mode) ? mode : 'ffa', resumeToken));
    }

    private findQuickMatch(socket: PlayerSocket, mode: RoomMode, resumeToken: unknown): void {
        if (!socket.connected) return;
        // Still playing this elsewhere, or dropped out of it: carry on rather than start over.
        const visit = this.visits.find(socket, resumeToken);
        const meta = visit && this.roomsService.getMeta(visit.roomId);
        if (visit && visit.socket !== socket && meta?.kind === 'quick' && meta.mode === mode && meta.startTime) {
            this.resumeVisit(visit, socket);
            return;
        }
        if (this.isServerFull(socket, resumeToken)) {
            socket.emit('matchmakingRejected', { message: SERVER_FULL });
            return;
        }
        this.leaveForAnother(socket, resumeToken);

        const existingRoomId = this.roomsService.findAvailableRoom(mode);

        if (existingRoomId) {
            this.joinSocketToRoom(socket, existingRoomId);
            return;
        }

        const roomId = this.roomsService.createRoom(mode);
        this.joinSocketToRoom(socket, roomId);
        this.startMatch(roomId);
        this.botsService.open(roomId, mode, this.server);
    }

    /** No seat left on the whole server. Someone who already has one keeps it by moving. */
    isServerFull(socket: PlayerSocket, resumeToken: unknown): boolean {
        const own = this.visits.find(socket, resumeToken) ? 1 : 0;
        return this.roomsService.countRealPlayers() - own >= MAX_SERVER_PLAYERS;
    }

    @SubscribeMessage('cancelMatchmaking')
    async handleCancelMatchmaking(
        @ConnectedSocket() socket: PlayerSocket,
    ) {
        // The room may already have been assigned.
        await this.roomsService.exclusive(() => this.leaveCurrentRoom(socket));
        socket.emit('cancelledMatchmaking');
    }

    // ─────────────────────── MOVEMENT ───────────────────────

    // NOTE: the client must emit a single object payload:
    //   socket.emit('updatePositionAndCamera', { position, velocity, cameraDirection, roomId })
    // The legacy server used multiple positional args which NestJS @MessageBody cannot receive.
    @SubscribeMessage('updatePositionAndCamera')
    handleUpdatePositionAndCamera(
        @ConnectedSocket() socket: PlayerSocket,
        @MessageBody() payload: MovementPayload,
    ) {
        const match = this.matchOf(socket, payload?.roomId);
        if (!match || !socket.connected) return; // a move read just after they quit
        const { roomId, playerId } = match;
        const { position, velocity, cameraDirection } = payload;

        if (!position || !velocity || !cameraDirection) {
            console.log(
                `[Movement] Dropped malformed payload from ${socket.id}:`,
                payload,
            );
            return;
        }

        const player = this.playersService.getPlayerFromRoom(roomId, playerId);
        if (!player || player.isDead) return; // the respawn chooses where they stand next
        const pos = new Vector3(position.x, position.y, position.z);
        const vel = new Vector3(velocity.x, velocity.y, velocity.z);
        const cam = new Vector3(cameraDirection.x, cameraDirection.y, cameraDirection.z);
        if (![...pos, ...vel, ...cam].every(Number.isFinite)) return;
        if (!player.cameraDirection.equals(cam) || player.position.distanceToSquared(pos) > 1e-4) {
            player.lastActiveAt = Date.now();
        }

        const verdict = this.movementService.moveClient(
            this.server, roomId, player, pos, vel, cam, this.potionsService.speedMultiplier(playerId),
        );
        if (verdict === 'ok') this.combatService.notePlayerMoved(player, payload.moving === true);
    }

    // ─────────────────────── COMBAT ───────────────────────

    // The fireball cooldown, the dead/shielded check and the origin sanity
    // check all live in FireballService: a modified client gains nothing by
    // skipping its own cooldown.
    @SubscribeMessage('castFireball')
    handleCastFireball(
        @ConnectedSocket() socket: PlayerSocket,
        @MessageBody() payload: CastFireballPayload,
    ) {
        const match = this.matchOf(socket, payload?.roomId);
        if (!match) return;
        this.noteActivity(match);
        this.fireballService.castFireball(
            { id: match.playerId, username: socket.username, rttMs: socket.rttMs },
            payload,
            this.server,
        );
    }

    // A slam begins: how far it drops from here multiplies its damage.
    @SubscribeMessage('slam')
    handleSlam(@ConnectedSocket() socket: PlayerSocket, @MessageBody() payload: { roomId: string }) {
        const match = this.matchOf(socket, payload?.roomId);
        if (!match) return;
        this.noteActivity(match);
        this.combatService.noteAttack(match.roomId, match.playerId, this.server);
        this.stompService.startSlam(match.playerId);
    }

    // A slam landed. Cooldown, mana and position are StompService's to check.
    @SubscribeMessage('stomp')
    handleStomp(
        @ConnectedSocket() socket: PlayerSocket,
        @MessageBody() payload: { roomId: string },
    ) {
        const match = this.matchOf(socket, payload?.roomId);
        if (!match) return;
        this.stompService.stomp(match.roomId, { id: match.playerId, username: socket.username }, this.server);
    }

    @SubscribeMessage('setShield')
    handleSetShield(
        @ConnectedSocket() socket: PlayerSocket,
        @MessageBody() payload: { roomId: string; up: boolean },
    ) {
        const match = this.matchOf(socket, payload?.roomId);
        if (!match) return;
        this.noteActivity(match);
        this.combatService.setShield(
            match.roomId,
            match.playerId,
            payload.up === true,
            this.server,
        );
    }

    // ─────────────────────── MISC ───────────────────────

    @SubscribeMessage('playerWalking')
    handlePlayerWalking(@ConnectedSocket() socket: PlayerSocket) {
        const match = this.matchOf(socket);
        if (match) socket.to(match.roomId).emit('playerWalking', { userId: match.playerId });
    }

    @SubscribeMessage('playerStopped')
    handlePlayerStopped(@ConnectedSocket() socket: PlayerSocket) {
        const match = this.matchOf(socket);
        if (match) socket.to(match.roomId).emit('playerStopped', { userId: match.playerId });
    }

    // ─────────────────────── HELPERS ───────────────────────

    /**
     * The running match this socket is in and who it is there, or null. Both
     * always come from the socket's membership; `claimed` is the room a message says it is for,
     * so one left over from an earlier room is dropped.
     */
    private matchOf(socket: PlayerSocket, claimed?: unknown): { roomId: string; playerId: string } | null {
        const { roomId, playerId } = socket.data;
        if (!roomId || !playerId || !this.started.has(roomId)) return null;
        return claimed === undefined || claimed === roomId ? { roomId, playerId } : null;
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

    /** Play begins: everything that ticks during it starts. It has no end of its own (see endVisit). Call inside `exclusive`. */
    startMatch(roomId: string): void {
        const startTime = Date.now();
        this.roomsService.setStarted(roomId, startTime);
        for (const player of Object.values(this.playersService.getEveryoneInRoom(roomId))) {
            player.lifeStartedAt = startTime;
            player.lastActiveAt = startTime;
        }
        const inTeams = this.roomsService.getMeta(roomId)?.mode === 'teams';
        if (inTeams) this.placeTeams(roomId);
        // Before anything below sends its first event.
        this.replays.matchStarted(roomId, startTime, () => this.replayStart(roomId));
        this.started.add(roomId);
        this.combatService.startRegen(roomId, this.server);
        this.potionsService.startRoom(roomId, this.server);
        this.manaService.startRoom(roomId, this.server);
        if (inTeams) this.combatService.startTeams(roomId, this.server);
        this.server.to(roomId).emit('gameStarted', { startTime });
        for (const player of Object.values(this.playersService.getAllPlayersFromRoom(roomId))) {
            this.combatService.shieldSpawn(roomId, player, this.server);
        }
        this.stats.matchStarted(roomId, this.socketsIn(roomId).map(statSocket), () => this.roomsService.getMeta(roomId));
        this.notifyFriendsOf(roomId);
    }

    /** Everything true in an arena right now, for a recording that starts in the middle of it. */
    private replayStart(roomId: string): ReplayStart | null {
        const meta = this.roomsService.getMeta(roomId);
        if (!meta) return null;
        // Without those whose body is gone: nobody sees them.
        const players = Object.entries(this.playersService.getAllPlayersFromRoom(roomId)).map(([id, p]) => ({ ...p, id }));
        const { spots, effects } = this.potionsService.snapshotFor(roomId, players.map((p) => p.id));
        const teamScores = this.combatService.teamScoresOf(roomId);
        const events: ReplayStart['events'] = players.map(({ id, username, team, health, isDead, kills, deaths, assists, score }) =>
            ['playerJoined', { id, username, team, health, isDead, kills, deaths, assists, score }]);
        events.push(['potionsState', { spots }]);
        for (const effect of effects) events.push(['playerEffect', effect]);
        for (const p of players) if (p.shieldUp) events.push(['shieldChanged', { id: p.id, up: true }]);
        if (teamScores) events.push(['teamScores', teamScores]);
        events.push(...this.standingEvents(roomId));
        return { matchId: meta.matchId, kind: meta.kind, players, events };
    }

    /** What was broadcast before a newcomer, or a recording, was there to hear it, and still holds. */
    private standingEvents(roomId: string): ReplayStart['events'] {
        const players = this.playersService.getAllPlayersFromRoom(roomId);
        const events: ReplayStart['events'] = this.manaService.orbsIn(roomId).map((orb) => ['orbLevel', orb]);
        // Streak levels (rune rings, fireball colours).
        for (const l of this.combatService.levelsFor(Object.keys(players))) {
            events.push(['playerLevel', { ...l, username: players[l.id]?.username ?? '' }]);
        }
        events.push(['kingChanged', this.combatService.kingOf(roomId) ?? { id: null }]);
        for (const id of this.combatService.healingIn(roomId)) events.push(['playerRegen', { id, on: true }]);
        for (const [id, player] of Object.entries(players)) {
            if (isSpawnShielded(player)) events.push(['spawnShield', { id, up: true }]);
        }
        return events;
    }

    /**
     * Stands each team on its own side of the map. Players got a place when they
     * joined the waiting room, but teams are only final now.
     */
    private placeTeams(roomId: string): void {
        const players = Object.entries(this.playersService.getAllPlayersFromRoom(roomId));
        const places = this.physicsService.teamStartPositions(players.map(([, p]) => p.team ?? 'blue'));
        players.forEach(([id], i) => {
            this.playersService.updatePlayerInRoom(roomId, id, { position: places[i] });
            this.physicsService.updatePlayerCell(roomId, id, places[i]);
            this.server.to(id).emit('spawnPoint', places[i]);
        });
    }

    /** Tells everyone in a waiting room why it closed. The caller removes the room. */
    closeRoom(roomId: string, message: string): void {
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
        this.visits.clearRoom(roomId);
        const sockets = this.socketsIn(roomId);
        this.server.in(roomId).socketsLeave(roomId);
        for (const socket of sockets) {
            this.detach(socket);
            this.presence.statusChanged(socket.accountId);
        }
    }

    /** Makes a socket the one that plays a visit, and lets it hear the room. */
    private attach(socket: PlayerSocket, visit: Visit): void {
        void socket.join(visit.roomId);
        void socket.join(visit.id); // what server.to(playerId) reaches
        socket.data.roomId = visit.roomId;
        socket.data.playerId = visit.id;
        socket.data.joinedAt = visit.joinedAt;
    }

    /** Unties a socket from the player it was playing as: it neither moves them nor hears the room any more. */
    private detach(socket: PlayerSocket): void {
        const { roomId, playerId } = socket.data;
        if (roomId) void socket.leave(roomId);
        if (playerId) void socket.leave(playerId);
        socket.data.roomId = undefined;
        socket.data.playerId = undefined;
    }

    private socketsIn(roomId: string): PlayerSocket[] {
        return [...(this.server.sockets.adapter.rooms.get(roomId) ?? [])]
            .map((id) => this.server.sockets.sockets.get(id) as PlayerSocket | undefined)
            .filter((s): s is PlayerSocket => !!s);
    }

    private notifyFriendsOf(roomId: string): void {
        for (const socket of this.socketsIn(roomId)) this.presence.statusChanged(socket.accountId);
    }

    /** A player-made room as players see it; null for the arenas Find Match fills and closed rooms. */
    describeRoom(roomId: string): RoomInfo | null {
        const meta = this.roomsService.getMeta(roomId);
        if (meta?.kind !== 'custom') return null;
        return {
            roomId,
            hostId: meta.hostId ?? '',
            hostName: meta.hostName ?? '',
            visibility: meta.visibility!,
            status: meta.startTime ? 'playing' : 'waiting',
            startTime: meta.startTime,
            playerCount: this.playersService.countPlayers(roomId),
            maxPlayers: MAX_PLAYERS,
            mode: meta.mode,
        };
    }

    /** The room among `roomIds` that this account hosts, if any. */
    hostedRoom(accountId: number, roomIds: string[]): RoomInfo | null {
        for (const roomId of roomIds) {
            if (this.roomsService.getMeta(roomId)?.hostAccountId === accountId) {
                return this.describeRoom(roomId);
            }
        }
        return null;
    }

    // ─────────────────────── VISITS: AWAY, BACK, GONE ───────────────────────

    /**
     * Their connection dropped (or the tab closed) in a running match. The body
     * stays for BODY_STAYS_MS and can be killed; the life waits VISIT_KEPT_MS.
     */
    private goAway(visit: Visit): void {
        const player = this.playersService.getPlayerFromRoom(visit.roomId, visit.id);
        if (!player) return;
        this.standDown(visit, player);
        this.visits.goAway(
            visit,
            () => this.removeBody(visit, player),
            () => this.endVisit(visit, 'timed out'),
        );
        this.presence.statusChanged(visit.accountId);
    }

    /** Nobody is moving this body any more: it stops, its shield drops, and nothing heals or refills. */
    private standDown(visit: Visit, player: Player): void {
        const { roomId, id } = visit;
        this.combatService.setShield(roomId, id, false, this.server);
        player.away = true;
        this.manaService.setPaused(id, true);
        this.server.to(roomId).emit('playerStopped', { userId: id });
        if (player.isDead) return;
        this.movementService.move(
            this.server, roomId, { id, username: visit.username }, player.position, new Vector3(), player.cameraDirection,
        );
    }

    /** Away too long to stand around. The seat and the life are kept. */
    private removeBody(visit: Visit, player: Player): void {
        const { roomId, id } = visit;
        player.bodyGone = true;
        this.physicsService.removeFromGrid(id);
        this.stompService.forgetPlayer(id);
        this.potionsService.bodyGone(roomId, id, this.server);
        this.combatService.bodyGone(roomId, id, this.server);
        this.server.to(roomId).emit('playerLeft', { id });
        this.server.to(roomId).emit('playerDisconnected', id, visit.username);
    }

    /** Puts `socket` in the place of whoever played this visit before: the same player after a drop, or in a newer tab. */
    private resumeVisit(visit: Visit, socket: PlayerSocket): void {
        const { roomId, id } = visit;
        const player = this.playersService.getPlayerFromRoom(roomId, id);
        if (!player) return;
        if (visit.socket) this.replaceSocket(visit.socket);
        const away = visit.away;
        this.visits.attach(visit, socket);
        socket.username = visit.username;
        this.attach(socket, visit);
        this.stats.reconnected(roomId, statSocket(socket));

        const now = Date.now();
        player.away = undefined;
        player.lastActiveAt = now;
        // The wait before healing stood still too.
        if (away) player.lastHitAt += now - Math.max(away.since, player.lastHitAt);
        this.manaService.setPaused(id, false);
        const returned = !!player.bodyGone;
        if (returned) this.returnBody(visit, player);

        this.sendVisit(socket, visit);
        if (returned) this.announceReturn(socket, visit, player);
        // Their respawn waited if it came due while they were away.
        if (player.isDead) this.combatService.scheduleRespawn(roomId, id, player, this.server);
        this.presence.statusChanged(visit.accountId);
    }

    /** Everything the match page needs: how they stand, then the arena around them. */
    private sendVisit(socket: PlayerSocket, visit: Visit): void {
        const { roomId, id } = visit;
        const player = this.playersService.getPlayerFromRoom(roomId, id);
        if (!player) return;
        const resumed: VisitResumed = {
            position: player.position,
            cameraDirection: player.cameraDirection,
            health: player.health,
            mana: Math.floor(this.manaService.manaOf(id)),
            isDead: player.isDead,
            respawnMs: player.isDead ? this.combatService.respawnsInMs(player) : 0,
            killerId: player.killedBy?.id,
            killerName: player.killedBy?.name,
            lastLife: player.isDead ? player.lastLife : undefined,
        };
        socket.emit('visitResumed', resumed);
        this.sendRoomState(socket, visit, player.position);
        if (!player.isDead) this.movementService.introduceNearby(this.server, roomId, id);
    }

    /** Their old body is gone: the same life goes on far from everyone. */
    private returnBody({ roomId, id }: Visit, player: Player): void {
        player.bodyGone = undefined;
        if (player.isDead) return; // the respawn finds them a place
        const position = this.physicsService.getSpawnPosition(roomId);
        this.playersService.updatePlayerInRoom(roomId, id, { position, velocity: new Vector3() });
        this.physicsService.updatePlayerCell(roomId, id, position);
    }

    /** To everyone else they come back as a newcomer would, but with what they had. */
    private announceReturn(socket: PlayerSocket, { roomId, id, username }: Visit, player: Player): void {
        const others = this.server.to(roomId).except(socket.id);
        others.emit('playerJoined', { ...publicPlayer(player), id });
        others.emit('playerLevel', { id, level: this.combatService.levelOf(id), username });
        others.emit('orbLevel', { id, level: this.manaService.orbOf(id) });
        for (const effect of this.potionsService.snapshotFor(roomId, [id]).effects) others.emit('playerEffect', effect);
        this.combatService.updateKing(roomId, this.server);
        if (!player.isDead) this.combatService.shieldSpawn(roomId, player, this.server);
    }

    /** A newer tab plays on in this one's place. It is told why, and must not reconnect by itself. */
    private replaceSocket(old: PlayerSocket): void {
        old.emit('replaced');
        this.detach(old);
    }

    /** Takes a socket out of the visit it plays, on the player's own wish. Call inside `exclusive`. */
    leaveCurrentRoom(socket: PlayerSocket): void {
        const visit = this.visits.playedBy(socket);
        if (visit) this.leave(visit);
    }

    /**
     * Someone is about to enter another room: whatever they still play, here or
     * in another tab, ends. Call inside `exclusive`.
     */
    leaveForAnother(socket: PlayerSocket, resumeToken: unknown): void {
        const visit = this.visits.find(socket, resumeToken);
        if (!visit) return;
        if (visit.socket && visit.socket !== socket) this.replaceSocket(visit.socket);
        this.leave(visit);
    }

    // Leaving in the middle of a fight leaves the body in it for a moment.
    private leave(visit: Visit): void {
        const player = this.playersService.getPlayerFromRoom(visit.roomId, visit.id);
        const fighting = Date.now() - (player?.lastFoughtAt ?? 0) < LEAVE_COMBAT_WINDOW_MS;
        if (!player || player.isDead || player.bodyGone || !fighting || !this.started.has(visit.roomId)) {
            this.endVisit(visit);
            return;
        }
        if (visit.socket) this.detach(visit.socket);
        this.standDown(visit, player);
        this.visits.startLeaving(visit, () => this.endVisit(visit));
        this.presence.statusChanged(visit.accountId);
    }

    /**
     * Ends a visit: saves it and the life it was in, tells the others, hands over
     * the host role, and removes the room when no real players are left.
     */
    private endVisit(visit: Visit, why: LifeEnd = 'left'): void {
        const { roomId, id } = visit;
        const { socket } = visit;
        if (this.visits.get(id) !== visit) return;
        const meta = this.roomsService.getMeta(roomId);
        const player = this.playersService.getPlayerFromRoom(roomId, id);
        if (player) this.saveLives([[roomId, player, why]], true);
        this.visits.end(visit);
        this.stats.playerLeft(roomId, id);
        if (socket) this.detach(socket);
        this.forgetInMatch(id);
        this.playersService.deletePlayer(roomId, id);
        this.combatService.updateTeamScores(roomId, this.server);
        if (!player?.bodyGone) {
            this.server.to(roomId).emit('playerLeft', { id });
            // Match pages listen for this one.
            this.server.to(roomId).emit('playerDisconnected', id, visit.username);
        }
        this.server.to(roomId).emit('roomNotice', { name: visit.username, joined: false });

        if (this.reapIfNoRealPlayersLeft(roomId)) {
            // nothing left to hand over
        } else if (meta?.kind === 'custom') {
            if (meta.hostId === id) this.replaceHost(roomId, !!meta.startTime);
        } else {
            void this.botsService.balance(roomId, this.server);
        }
        this.presence.statusChanged(visit.accountId);
    }

    /**
     * The match page asks on opening and after every reconnect: may this socket
     * play in this room? Takes the visit over from an older tab if need be.
     */
    @SubscribeMessage('arena:resume')
    handleResume(@ConnectedSocket() socket: PlayerSocket, @MessageBody() body: { roomId?: unknown; resumeToken?: unknown }) {
        const visit = this.visits.find(socket, body?.resumeToken);
        // `boot` tells a browser that kept trying whether the server restarted meanwhile.
        if (!visit || visit.roomId !== body?.roomId || !this.started.has(visit.roomId)) return { status: 'over', boot: BOOT_ID };
        // On the same connection too: the page opened after the lobby heard the news.
        if (visit.socket !== socket) this.resumeVisit(visit, socket);
        else this.sendVisit(socket, visit);
        return { status: 'in', boot: BOOT_ID };
    }

    /** True if this person already plays in this room; an older tab of theirs is replaced. Call inside `exclusive`. */
    resumeIn(socket: PlayerSocket, roomId: string, resumeToken: unknown): boolean {
        const visit = this.visits.find(socket, resumeToken);
        if (visit?.roomId !== roomId) return false;
        if (visit.socket !== socket) this.resumeVisit(visit, socket);
        return true;
    }

    /** For the lobby: a run this person dropped out of, or plays in another tab, and could carry on here. */
    @SubscribeMessage('arena:current')
    handleCurrent(@ConnectedSocket() socket: PlayerSocket, @MessageBody() body: { resumeToken?: unknown }) {
        const visit = this.visits.find(socket, body?.resumeToken);
        const mode = visit && this.roomsService.getMeta(visit.roomId)?.mode;
        if (!visit || !mode || visit.socket === socket || !this.started.has(visit.roomId)) return { visit: null };
        return {
            visit: {
                roomId: visit.roomId,
                mode,
                // Missing while another tab is playing it.
                endsInMs: visit.away ? Math.max(0, visit.away.since + VISIT_KEPT_MS - Date.now()) : undefined,
            },
        };
    }

    // The logged-in player who has been in the room longest takes over. With only
    // guests left, a waiting room closes and a running match plays on hostless.
    private replaceHost(roomId: string, playing: boolean): void {
        const [next] = this.socketsIn(roomId)
            .filter((s) => s.accountId)
            .sort((a, b) => a.data.joinedAt! - b.data.joinedAt!);

        if (!next && !playing) {
            this.closeRoom(roomId, 'The host left, so the room closed.');
            this.roomsService.removeRoom(roomId);
            return;
        }
        this.roomsService.setHost(roomId, next?.accountId ?? 0, next?.data.playerId ?? '', next?.username ?? '');
        this.server.to(roomId).emit('roomUpdated', { room: this.describeRoom(roomId) });
        this.presence.statusChanged(next?.accountId);
    }

    /**
     * Enrolls a socket into a room: adds the player, joins socket.io room, emits all
     * required events to the joining player and existing room members. Call inside `exclusive`.
     */
    joinSocketToRoom(
        socket: PlayerSocket,
        roomId: string,
        playerId: string = randomUUID(),
    ): void {
        const meta = this.roomsService.getMeta(roomId);
        // Bots don't count: they make room, or fill in, to keep the sides even.
        const team =
            meta?.mode === 'teams'
                ? teamForNewcomer(
                      Object.values(this.playersService.getEveryoneInRoom(roomId)).filter((p) => !p.isBot),
                      this.combatService.teamScoresOf(roomId),
                  )
                : undefined;
        const { player: enrolled, spawnPoint } = this.matchmakingService.enrollPlayer(
            playerId,
            socket.username,
            roomId,
            socket.accountId,
            team,
        );
        this.rate(enrolled);

        const { visit, resumeToken } = this.visits.start(playerId, roomId, socket);
        this.attach(socket, visit);
        this.stats.playerJoined(roomId, statSocket(socket));
        this.sendRoomState(socket, visit, spawnPoint, resumeToken);

        // BUG-09 fix: broadcast actual spawn position, not Vector3(0,0,0)
        socket.to(roomId).emit('playerJoined', {
            id: playerId,
            username: socket.username,
            team,
            position: spawnPoint,
            velocity: new Vector3(0, 0, 0),
            health: 100,
            kills: 0,
            deaths: 0,
            isDead: false,
        });
        const player = this.playersService.getPlayerFromRoom(roomId, playerId);
        if (player && meta?.startTime) this.combatService.shieldSpawn(roomId, player, this.server);
        void this.botsService.balance(roomId, this.server);
        // Shown on screen.
        socket.to(roomId).emit('roomNotice', { name: socket.username, joined: true });
        this.presence.statusChanged(socket.accountId);
    }

    /** Everything a player needs to know about the room they are in, themselves included. */
    private sendRoomState(socket: PlayerSocket, visit: Visit, spawnPoint: Vector3, resumeToken?: string): void {
        const { roomId } = visit;
        socket.emit('spawnPoint', spawnPoint);
        // `room` only for player-made rooms, which show a waiting room instead of filling up.
        // `resumeToken` is secret, and goes to this socket alone.
        socket.emit('roomAssigned', {
            roomId, playerId: visit.id, resumeToken, boot: BOOT_ID, room: this.describeRoom(roomId) ?? undefined,
        });

        const startTime = this.roomsService.getMeta(roomId)?.startTime;
        if (startTime) socket.emit('gameStarted', { startTime });
        const teamScores = this.combatService.teamScoresOf(roomId);
        if (teamScores) socket.emit('teamScores', teamScores);

        const roomPlayers = this.playersService.getAllPlayersFromRoom(roomId);
        socket.emit('roomSnapshot', {
            roomPlayers: Object.fromEntries(
                Object.entries(roomPlayers).map(([id, player]) => [id, publicPlayer(player)]),
            ),
        });
        // Potion boxes and active potion effects in the room.
        socket.emit('potionsSnapshot', this.potionsService.snapshotFor(roomId, Object.keys(roomPlayers)));
        for (const [event, payload] of this.standingEvents(roomId)) socket.emit(event, payload);
    }
}
