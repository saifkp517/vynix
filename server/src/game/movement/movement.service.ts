import { Injectable } from '@nestjs/common';
import type { Server } from 'socket.io';
import { Vector3 } from 'three';

import { ReplaysService } from '../../stats/replays.service';
import { PlayersService } from '../players/players.service';
import { PhysicsService } from '../physics/physics.service';

@Injectable()
export class MovementService {
  constructor(
    private readonly playersService: PlayersService,
    private readonly physicsService: PhysicsService,
    private readonly replays: ReplaysService,
  ) {}

  /**
   * Applies a move (player or bot): tells everyone nearby, then saves it.
   *
   * Only players nearby hear about moves, so when two get too far apart each is
   * told once ('playerOutOfRange'); otherwise the other would stay frozen where
   * they were last seen. All of it is sent before the first await: a move sent
   * after a slow save could arrive after "player left" and bring them back.
   */
  async move(
    server: Server,
    roomId: string,
    mover: { id: string; username: string },
    position: Vector3,
    velocity: Vector3,
    cameraDirection: Vector3,
  ): Promise<void> {
    const { nearby, entered, left } = this.physicsService.updatePlayerCell(roomId, mover.id, position);
    this.physicsService.recordPosition(mover.id, position);
    this.replays.moved(roomId, mover, position, cameraDirection);

    for (const id of left) {
      server.to(id).emit('playerOutOfRange', { id: mover.id });
      server.to(mover.id).emit('playerOutOfRange', { id });
    }
    for (const id of nearby) {
      server.to(id).emit('playerMoved', { ...mover, position, velocity, cameraDirection });
    }

    await this.playersService.updatePlayerInRoom(roomId, mover.id, { position, velocity, cameraDirection });
    await Promise.all(entered.map((id) => this.introduce(server, roomId, id, mover.id)));
  }

  /** Shows `to` where `id` is now: someone standing still (a healing bot) sends no moves of their own. */
  private async introduce(server: Server, roomId: string, id: string, to: string): Promise<void> {
    const player = await this.playersService.getPlayerFromRoom(roomId, id);
    if (!player || player.isDead || !this.physicsService.areNearby(roomId, to, id)) return;
    server.to(to).emit('playerMoved', {
      id,
      username: player.username,
      position: player.position,
      velocity: player.velocity,
      cameraDirection: player.cameraDirection,
    });
  }

  /**
   * Everyone alive in the room, for the radar: the only thing players hear about
   * those too far away for 'playerMoved'. Whole units, [id, x, z], to stay small.
   */
  async sendRadar(server: Server, roomId: string): Promise<void> {
    const players = await this.playersService.getAllPlayersFromRoom(roomId);
    const dots = Object.entries(players)
      .filter(([, p]) => !p.isDead)
      .map(([id, p]) => [id, Math.round(p.position.x), Math.round(p.position.z)]);
    server.to(roomId).emit('radar', dots);
  }
}
