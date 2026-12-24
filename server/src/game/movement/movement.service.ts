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
   * they were last seen.
   */
  move(
    server: Server,
    roomId: string,
    mover: { id: string; username: string },
    position: Vector3,
    velocity: Vector3,
    cameraDirection: Vector3,
  ): void {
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

    this.playersService.updatePlayerInRoom(roomId, mover.id, { position, velocity, cameraDirection });
    for (const id of entered) this.introduce(server, roomId, id, mover.id);
  }

  /** Shows a player everyone near them, for a page that has just opened: those standing still would stay unseen. */
  introduceNearby(server: Server, roomId: string, to: string): void {
    for (const id of Object.keys(this.playersService.getAllPlayersFromRoom(roomId))) {
      if (id !== to) this.introduce(server, roomId, id, to);
    }
  }

  /** Shows `to` where `id` is now: someone standing still (a healing bot) sends no moves of their own. */
  private introduce(server: Server, roomId: string, id: string, to: string): void {
    const player = this.playersService.getPlayerFromRoom(roomId, id);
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
  sendRadar(server: Server, roomId: string): void {
    const players = this.playersService.getAllPlayersFromRoom(roomId);
    const dots = Object.entries(players)
      .filter(([, p]) => !p.isDead)
      .map(([id, p]) => [id, Math.round(p.position.x), Math.round(p.position.z)]);
    server.to(roomId).emit('radar', dots);
  }
}
