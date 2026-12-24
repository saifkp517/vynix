import { Injectable } from '@nestjs/common';
import type { Server } from 'socket.io';
import { Vector3 } from 'three';

import { ReplaysService } from '../../stats/replays.service';
import { PlayersService } from '../players/players.service';
import { PhysicsService } from '../physics/physics.service';
import { PLAYER_HEIGHT, type Player } from '../players/players.types';
import { terrainHeight } from '../../../../shared/terrain';
import { MovementGuard, type Verdict } from './movement.guard';

const CANOPY_TOLERANCE = 2.5;
/** A player who keeps sending impossible moves is told where they are this often. */
const CORRECT_EVERY_MS = 250;

@Injectable()
export class MovementService {
  private readonly guard = new MovementGuard({
    groundAt: terrainHeight,
    onCanopy: (x, y, z) => this.physicsService.isOnCanopy(x, y, z, CANOPY_TOLERANCE),
  });
  private readonly correctedAt = new Map<string, number>();

  constructor(
    private readonly playersService: PlayersService,
    private readonly physicsService: PhysicsService,
    private readonly replays: ReplaysService,
  ) {}

  /**
   * A move a client reports. An impossible one (see MovementGuard) is not made:
   * the player stays where they last were and their client is put back there.
   */
  moveClient(
    server: Server,
    roomId: string,
    player: Player,
    position: Vector3,
    velocity: Vector3,
    cameraDirection: Vector3,
    speed: number,
    now = Date.now(),
  ): Verdict {
    const id = player.playerId;
    const verdict = this.guard.check(id, player.position, position, speed, now);
    if (verdict === 'ok') {
      this.move(server, roomId, { id, username: player.username }, position, velocity, cameraDirection);
    } else if (verdict === 'reject' && now - (this.correctedAt.get(id) ?? 0) >= CORRECT_EVERY_MS) {
      this.correctedAt.set(id, now);
      this.putBack(server, roomId, player, now);
    }
    return verdict;
  }

  // Where they last were, or the ground below: whoever is flying must come down.
  private putBack(server: Server, roomId: string, player: Player, now: number): void {
    const { x, y, z } = player.position;
    const position = player.position.clone();
    if (!this.physicsService.isOnCanopy(x, y, z, CANOPY_TOLERANCE)) position.y = terrainHeight(x, z) + PLAYER_HEIGHT;
    this.guard.putBack(player.playerId, position, now);
    this.move(server, roomId, { id: player.playerId, username: player.username }, position, new Vector3(), player.cameraDirection);
    server.to(player.playerId).emit('positionCorrection', { position });
  }

  /** The server pushes a player (knockback), whose client then moves by itself. */
  expectPush(playerId: string, impulse: Vector3, now = Date.now()): void {
    this.guard.push(playerId, impulse, now);
  }

  forgetPlayer(playerId: string): void {
    this.guard.forget(playerId);
    this.correctedAt.delete(playerId);
  }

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
