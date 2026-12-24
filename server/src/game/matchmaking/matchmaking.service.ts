import { Injectable } from '@nestjs/common';
import { Vector3 } from 'three';

import { PlayersService } from '../players/players.service';
import { PhysicsService } from '../physics/physics.service';
import { Player } from '../players/players.types';
import { ROOM_MODES, type RoomMode, type Team } from '../../../../shared/teams';

@Injectable()
export class MatchmakingService {
  /** One pool per mode, so nobody is put in a match they didn't pick. */
  private readonly pools: Record<RoomMode, Set<string>> = { ffa: new Set(), teams: new Set() };

  constructor(
    private readonly playersService: PlayersService,
    private readonly physicsService: PhysicsService,
  ) {}

  // ---- Wait pool management ----

  addToWaitPool(socketId: string, mode: RoomMode = 'ffa'): number {
    return this.pools[mode].add(socketId).size;
  }

  removeFromWaitPool(socketId: string): void {
    for (const mode of ROOM_MODES) this.pools[mode].delete(socketId);
  }

  /** Removes and returns everyone in the pool. */
  drainPool(mode: RoomMode = 'ffa'): string[] {
    const socketIds = [...this.pools[mode]];
    this.pools[mode].clear();
    return socketIds;
  }

  // ---- Player enrollment ----

  /**
   * Computes a safe spawn position via PhysicsService and adds the player to the room.
   * Does NOT join socket.io room or emit any events — the Gateway handles that.
   */
  enrollPlayer(
    playerId: string,
    username: string,
    roomId: string,
    accountId?: number,
    team?: Team,
  ): { player: Player; spawnPoint: Vector3 } {
    const spawnPoint = team
      ? this.physicsService.getRespawnPosition(roomId, playerId, team)
      : this.physicsService.getSpawnPosition(roomId);

    const player: Player = {
      playerId,
      room: roomId,
      position: spawnPoint,
      velocity: new Vector3(0, 0, 0),
      cameraDirection: new Vector3(0, 0, 0),
      username,
      accountId,
      team,
      isDead: false,
      kills: 0,
      deaths: 0,
      health: 100,
      lastHitAt: Date.now(),
      shieldUp: false,
      life: 1,
      lifeStartedAt: Date.now(),
    };

    this.playersService.setPlayerInRoom(player);
    this.physicsService.updatePlayerCell(roomId, playerId, spawnPoint);

    return { player, spawnPoint };
  }
}
