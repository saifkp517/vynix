import { Injectable } from '@nestjs/common';

import { randomInt, randomUUID } from 'node:crypto';

import { PlayersService } from '../players/players.service';
import { type RoomMode } from '../../../../shared/teams';

import { MAX_PLAYERS } from './rooms.constants';

/** What a player-made room adds to a plain one. Quick matches have no host. */
export interface CustomRoomOptions {
    /** 0 once every logged-in player has left a running match. */
    hostAccountId: number;
    hostSocketId: string;
    hostName: string;
    visibility: 'public' | 'private';
    durationMs: number;
}

export interface RoomMeta extends Partial<CustomRoomOptions> {
    kind: 'quick' | 'custom';
    mode: RoomMode;
    /** Permanent id for saved results: room numbers get reused. */
    matchId: string;
    startTime?: number;
    /** Of the running match. */
    duration?: number;
}

@Injectable()
export class RoomsService {
    private readonly rooms = new Map<string, RoomMeta>();
    // One pending timer per room: closing an idle waiting room, or game over.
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

    setRoomStart(roomId: string, startTime: number, duration: number): void {
        const meta = this.rooms.get(roomId);
        if (meta) Object.assign(meta, { startTime, duration });
    }

    getRoomStart(roomId: string): { startTime: number; duration: number } | null {
        const meta = this.rooms.get(roomId);
        if (!meta?.startTime) return null;

        return { startTime: meta.startTime, duration: meta.duration ?? 0 };
    }

    /** Creates a room under a free 4-digit number: a quick match, or a player-made room. */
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

    setHost(roomId: string, accountId: number, socketId: string, name: string): void {
        const meta = this.rooms.get(roomId);
        if (meta) Object.assign(meta, { hostAccountId: accountId, hostSocketId: socketId, hostName: name });
    }

    getAllRooms(): { roomId: string; playerCount: number }[] {
        return [...this.rooms.keys()].map((roomId) => ({
            roomId,
            playerCount: this.playersService.countPlayers(roomId),
        }));
    }

    /** A quick match in this mode with space. Never a player-made room: those are joined by choice. */
    findAvailableRoom(mode: RoomMode = 'ffa'): string | null {
        for (const { roomId, playerCount } of this.getAllRooms()) {
            if (playerCount >= MAX_PLAYERS) continue;
            const meta = this.getMeta(roomId);
            if (meta?.kind === 'quick' && meta.mode === mode) return roomId;
        }

        return null;
    }

    removeRoom(roomId: string): void {
        clearTimeout(this.timers.get(roomId));
        this.timers.delete(roomId);
        for (const listener of this.removedListeners) listener(roomId);
        this.playersService.clearRoom(roomId);
        this.rooms.delete(roomId);
    }

    /**
     * Ends a room after `delayMs`: calls onExpiry (while the room's data is still
     * there), then removes it. Replaces the room's previous timer; removing
     * the room earlier cancels it.
     */
    scheduleEnd(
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
