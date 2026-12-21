import { Injectable } from '@nestjs/common';

import { randomInt, randomUUID } from 'node:crypto';

import { RedisService } from '../redis/redis.service';
import { isRoomMode, type RoomMode } from '../../../../shared/teams';

import {
    MAX_PLAYERS,
    ROOM_KEY,
} from './rooms.constants';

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
}

@Injectable()
export class RoomsService {
    // One pending timer per room: closing an idle waiting room, or game over.
    private readonly timers = new Map<string, NodeJS.Timeout>();
    private readonly removedListeners: ((roomId: string) => void)[] = [];
    private queue: Promise<unknown> = Promise.resolve();

    constructor(
        private readonly redisService: RedisService,
    ) { }

    /**
     * Runs room changes (create, join, start, leave, end) one at a time, so
     * nobody joins a room that is being removed or takes a seat past the limit.
     * Never call it from inside another `exclusive`: that would wait forever.
     */
    exclusive<T>(change: () => Promise<T>): Promise<T> {
        const run = this.queue.then(change);
        this.queue = run.catch(() => undefined);
        return run;
    }

    /** `listener` must drop everything it holds for a room, as its number will be reused. */
    onRemoved(listener: (roomId: string) => void): void {
        this.removedListeners.push(listener);
    }

    getRoomPlayersKey(roomId: string) {
        return `roomPlayers:${roomId}`;
    }

    getRoomMetaKey(roomId: string) {
        return `roomMeta:${roomId}`;
    }

    async setRoomStart(roomId: string, startTime: number, duration: number): Promise<void> {
        await this.redisService.hSet(this.getRoomMetaKey(roomId), {
            startTime: String(startTime),
            duration: String(duration),
        });
    }

    async getRoomStart(
        roomId: string,
    ): Promise<{ startTime: number; duration: number } | null> {
        const meta = await this.redisService.hGetAll(this.getRoomMetaKey(roomId));

        if (!meta?.startTime) return null;

        return { startTime: Number(meta.startTime), duration: Number(meta.duration) };
    }

    /** Creates a room under a free 4-digit number: a quick match, or a player-made room. */
    async createRoom(mode: RoomMode = 'ffa', custom?: CustomRoomOptions): Promise<string> {
        for (let attempt = 0; attempt < 500; attempt++) {
            const roomId = String(randomInt(1000, 10000));
            // SADD answers 0 if the number is already in use.
            if (!(await this.redisService.sAdd(ROOM_KEY, roomId))) continue;

            await this.redisService.hSet(this.getRoomMetaKey(roomId), {
                kind: custom ? 'custom' : 'quick',
                mode,
                matchId: randomUUID(),
                ...(custom && {
                    hostAccountId: String(custom.hostAccountId),
                    hostSocketId: custom.hostSocketId,
                    hostName: custom.hostName,
                    visibility: custom.visibility,
                    durationMs: String(custom.durationMs),
                }),
            });
            return roomId;
        }
        throw new Error('No free room number');
    }

    async getMeta(roomId: string): Promise<RoomMeta | null> {
        const meta = await this.redisService.hGetAll(this.getRoomMetaKey(roomId));
        if (!meta?.kind) return null;

        return {
            kind: meta.kind as RoomMeta['kind'],
            mode: isRoomMode(meta.mode) ? meta.mode : 'ffa',
            matchId: meta.matchId,
            startTime: meta.startTime ? Number(meta.startTime) : undefined,
            ...(meta.kind === 'custom' && {
                hostAccountId: Number(meta.hostAccountId),
                hostSocketId: meta.hostSocketId,
                hostName: meta.hostName,
                visibility: meta.visibility as CustomRoomOptions['visibility'],
                durationMs: Number(meta.durationMs),
            }),
        };
    }

    async setHost(roomId: string, accountId: number, socketId: string, name: string): Promise<void> {
        await this.redisService.hSet(this.getRoomMetaKey(roomId), {
            hostAccountId: String(accountId),
            hostSocketId: socketId,
            hostName: name,
        });
    }

    async getAllRooms(): Promise<{ roomId: string; playerCount: number }[]> {
        const roomIds =
            await this.redisService.sMembers(
                ROOM_KEY,
            );

        const rooms: { roomId: string; playerCount: number }[] = [];

        for (const roomId of roomIds) {
            const playerCount =
                await this.redisService.sCard(
                    this.getRoomPlayersKey(roomId),
                );

            rooms.push({
                roomId,
                playerCount,
            });
        }

        return rooms;
    }

    /** A quick match in this mode with space. Never a player-made room: those are joined by choice. */
    async findAvailableRoom(mode: RoomMode = 'ffa'): Promise<string | null> {
        for (const { roomId, playerCount } of await this.getAllRooms()) {
            if (playerCount >= MAX_PLAYERS) continue;
            const meta = await this.getMeta(roomId);
            if (meta?.kind === 'quick' && meta.mode === mode) return roomId;
        }

        return null;
    }

    async removeRoom(roomId: string): Promise<void> {
        clearTimeout(this.timers.get(roomId));
        this.timers.delete(roomId);
        for (const listener of this.removedListeners) listener(roomId);

        const roomPlayersKey = this.getRoomPlayersKey(roomId);

        const socketIds =
            await this.redisService.sMembers(roomPlayersKey);

        const playerKeys = socketIds.map(
            (id) => `player:${roomId}:${id}`,
        );

        if (playerKeys.length) {
            await this.redisService.del(...playerKeys);
        }

        await this.redisService.del(roomPlayersKey);
        await this.redisService.del(this.getRoomMetaKey(roomId));
        // Last: until now nobody can be given this number.
        await this.redisService.sRem(ROOM_KEY, roomId);
    }

    /**
     * Ends a room after `delayMs`: calls onExpiry (while the room's data is still
     * in Redis), then removes it. Replaces the room's previous timer; removing
     * the room earlier cancels it.
     */
    scheduleEnd(
        roomId: string,
        onExpiry: (roomId: string) => Promise<void>,
        delayMs: number,
    ): void {
        clearTimeout(this.timers.get(roomId));
        const timer = setTimeout(() => {
            this.exclusive(async () => {
                // Removed or rescheduled while this waited its turn.
                if (this.timers.get(roomId) !== timer) return;
                await onExpiry(roomId);
                await this.removeRoom(roomId);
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
