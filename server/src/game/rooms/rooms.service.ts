import { Injectable } from '@nestjs/common';

import { randomInt, randomUUID } from 'node:crypto';

import { PlayersService } from '../players/players.service';
import { type RoomMode } from '../../../../shared/teams';

import { MAX_PLAYERS } from './rooms.constants';

/** What a player-made room adds to a plain arena, which has no host. */
export interface CustomRoomOptions {
    /** 0 once every logged-in player has left a running room. */
    hostAccountId: number;
    hostId: string;
    hostName: string;
    visibility: 'public' | 'private';
}

export interface RoomMeta extends Partial<CustomRoomOptions> {
    /** An arena that Find Match fills ('quick'), or a player-made room. */
    kind: 'quick' | 'custom';
    mode: RoomMode;
    /** Permanent id for saved results: room numbers get reused. */
    matchId: string;
    /** Missing in a waiting room. */
    startTime?: number;
}

@Injectable()
export class RoomsService {
    private readonly rooms = new Map<string, RoomMeta>();
    // One per waiting room, which closes if it isn't started. An arena has no end of its own.
    private readonly timers = new Map<string, NodeJS.Timeout>();
    private readonly removedListeners: ((roomId: string) => void)[] = [];
    private queue: Promise<unknown> = Promise.resolve();

    constructor(
        private readonly playersService: PlayersService,
    ) { }

    /**
     * Runs room changes (create, join, start, leave, end) one at a time, so
     * nobody joins a room that is being removed or takes a seat past the limit.
     * Never call it from inside another `exclusive`: that would wait forever.
     */
    exclusive<T>(change: () => T | Promise<T>): Promise<T> {
        const run = this.queue.then(change);
        this.queue = run.catch(() => undefined);
        return run;
    }

    /** `listener` must drop everything it holds for a room, as its number will be reused. */
    onRemoved(listener: (roomId: string) => void): void {
        this.removedListeners.push(listener);
    }

    /** Play begins, and goes on until the last real player's visit ends. */
    setStarted(roomId: string, startTime: number): void {
        const meta = this.rooms.get(roomId);
        if (meta) meta.startTime = startTime;
        clearTimeout(this.timers.get(roomId));
        this.timers.delete(roomId);
    }

    /** Creates a room under a free 4-digit number: an arena for Find Match, or a player-made room. */
    createRoom(mode: RoomMode = 'ffa', custom?: CustomRoomOptions): string {
        for (let attempt = 0; attempt < 500; attempt++) {
            const roomId = String(randomInt(1000, 10000));
            if (this.rooms.has(roomId)) continue;

            this.rooms.set(roomId, {
                kind: custom ? 'custom' : 'quick',
                mode,
                matchId: randomUUID(),
                ...custom,
            });
            return roomId;
        }
        throw new Error('No free room number');
    }

    /** The live record: change it only through this service. */
    getMeta(roomId: string): Readonly<RoomMeta> | null {
        return this.rooms.get(roomId) ?? null;
    }

    setHost(roomId: string, accountId: number, playerId: string, name: string): void {
        const meta = this.rooms.get(roomId);
        if (meta) Object.assign(meta, { hostAccountId: accountId, hostId: playerId, hostName: name });
    }

    /** `playerCount`: real players, those who may return included. */
    getAllRooms(): { roomId: string; playerCount: number }[] {
        return [...this.rooms.keys()].map((roomId) => ({
            roomId,
            playerCount: this.playersService.countRealPlayers(roomId),
        }));
    }

    /** The arena in this mode with the most real players that has space. Never a player-made room: those are joined by choice. */
    findAvailableRoom(mode: RoomMode = 'ffa'): string | null {
        const open = this.getAllRooms().filter(({ roomId, playerCount }) => {
            const meta = this.getMeta(roomId);
            return meta?.kind === 'quick' && meta.mode === mode && playerCount < MAX_PLAYERS;
        });
        return open.sort((a, b) => b.playerCount - a.playerCount)[0]?.roomId ?? null;
    }

    /** Real players on the whole server. */
    countRealPlayers(): number {
        return this.getAllRooms().reduce((sum, { playerCount }) => sum + playerCount, 0);
    }

    removeRoom(roomId: string): void {
        clearTimeout(this.timers.get(roomId));
        this.timers.delete(roomId);
        for (const listener of this.removedListeners) listener(roomId);
        this.playersService.clearRoom(roomId);
        this.rooms.delete(roomId);
    }

    /**
     * Closes a waiting room after `delayMs`: calls onExpiry (while the room's data is still
     * there), then removes it. Starting or removing the room earlier cancels it.
     */
    scheduleClose(
        roomId: string,
        onExpiry: (roomId: string) => void,
        delayMs: number,
    ): void {
        clearTimeout(this.timers.get(roomId));
        const timer = setTimeout(() => {
            this.exclusive(() => {
                // Removed or rescheduled while this waited its turn.
                if (this.timers.get(roomId) !== timer) return;
                onExpiry(roomId);
                this.removeRoom(roomId);
            }).catch((err) => {
                console.error(
                    `[RoomsService] Cleanup failed for room ${roomId}:`,
                    err,
                );
            });
        }, delayMs);
        this.timers.set(roomId, timer);
    }
}
