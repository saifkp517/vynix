import { Injectable } from '@nestjs/common';
import { Vector3 } from 'three';

import { PlayersService } from '../players/players.service';
import { PhysicsService } from '../physics/physics.service';
import { Player } from '../players/players.types';
import { type Team } from '../../../../shared/teams';

@Injectable()
export class MatchmakingService {
  constructor(
    private readonly playersService: PlayersService,
    private readonly physicsService: PhysicsService,
  ) {}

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
      lastActiveAt: Date.now(),
      shieldUp: false,
      life: 1,
      lifeStartedAt: Date.now(),
    };

    this.playersService.setPlayerInRoom(player);
    this.physicsService.updatePlayerCell(roomId, playerId, spawnPoint);

    return { player, spawnPoint };
  }
}
