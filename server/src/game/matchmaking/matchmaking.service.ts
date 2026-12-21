import { Injectable } from '@nestjs/common';
import { Vector3 } from 'three';

import { RedisService } from '../redis/redis.service';
import { PlayersService } from '../players/players.service';
import { PhysicsService } from '../physics/physics.service';
import { Player } from '../players/players.types';
import { DEFAULT_ROLE, type Role } from '../../../../shared/roles';
import { ROOM_MODES, type RoomMode, type Team } from '../../../../shared/teams';

/** One pool per mode, so nobody is put in a match they didn't pick. */
const poolKey = (mode: RoomMode) => `waitPool:${mode}`;

@Injectable()
export class MatchmakingService {
  constructor(
    private readonly redisService: RedisService,
    private readonly playersService: PlayersService,
    private readonly physicsService: PhysicsService,
  ) {}

  // ---- Wait pool management ----

  async addToWaitPool(socketId: string, mode: RoomMode = 'ffa'): Promise<number> {
    await this.redisService.sAdd(poolKey(mode), socketId);
    return this.redisService.sCard(poolKey(mode));
  }

  async removeFromWaitPool(socketId: string): Promise<void> {
    for (const mode of ROOM_MODES) await this.redisService.sRem(poolKey(mode), socketId);
  }

  async getPoolCount(mode: RoomMode = 'ffa'): Promise<number> {
    return this.redisService.sCard(poolKey(mode));
  }

  /**
   * Atomically removes all current pool members in one Redis SPOP call.
   * Reduces (but does not eliminate) the BUG-12 race window between sCard and pop.
   */
  async drainPool(mode: RoomMode = 'ffa'): Promise<string[]> {
    const count = await this.redisService.sCard(poolKey(mode));
    if (count === 0) return [];
    return this.redisService.sPopCount(poolKey(mode), count);
  }

  // ---- Player enrollment ----

  /**
   * Computes a safe spawn position via PhysicsService and persists player state in Redis.
   * Does NOT join socket.io room or emit any events — the Gateway handles that.
   */
  async enrollPlayer(
    socketId: string,
    username: string,
    roomId: string,
    accountId?: number,
    role: Role = DEFAULT_ROLE,
    team?: Team,
  ): Promise<{ player: Player; spawnPoint: Vector3 }> {
    const spawnPoint = team
      ? await this.physicsService.getRespawnPosition(roomId, socketId, team)
      : await this.physicsService.getSpawnPosition(roomId);

    const player: Player = {
      socketId,
      room: roomId,
      position: spawnPoint,
      velocity: new Vector3(0, 0, 0),
      cameraDirection: new Vector3(0, 0, 0),
      username,
      accountId,
      role,
      team,
      isDead: false,
      kills: 0,
      deaths: 0,
      health: 100,
      lastHitAt: Date.now(),
      shieldUp: false,
    };

    await this.playersService.setPlayerInRoom(player);
    this.physicsService.updatePlayerCell(roomId, socketId, spawnPoint);

    return { player, spawnPoint };
  }
}
