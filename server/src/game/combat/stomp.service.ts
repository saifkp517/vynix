import { Injectable } from '@nestjs/common';
import { Server } from 'socket.io';

import { distancePower } from '../../../../shared/distancePower';
import { EXPLOSION_RADIUS } from '../../../../shared/fireball';
import {
  STOMP_COOLDOWN_MS,
  STOMP_LEVEL_RADIUS,
  STOMP_MANA_COST,
  STOMP_RADIUS,
  stompDamage,
} from '../../../../shared/roles';
import { killStyle } from '../../../../shared/scoring';
import { PhysicsService } from '../physics/physics.service';
import { PlayersService } from '../players/players.service';
import { PLAYER_HEIGHT, PLAYER_HITBOX_Y_OFFSET, type ShooterIdentity } from '../players/players.types';
import { CombatService } from './combat.service';
import { ManaService } from './mana.service';

// Stomps bunched up in transit still count (same idea as the fireball's slack).
export const STOMP_COOLDOWN_SLACK_MS = 60;
// Longer than any hang and fall: a slam started before this was called off.
const SLAM_MAX_MS = 5000;

/**
 * The stomper's attack. The client says when its slam starts and when it lands;
 * how far it dropped (which multiplies the damage), where it lands and who is hit
 * are decided here, from the positions the server has.
 */
@Injectable()
export class StompService {
  private readonly lastStompAt = new Map<string, number>();
  /** Slams on their way down: the height they started from. */
  private readonly slams = new Map<string, { y: number; at: number }>();

  constructor(
    private readonly playersService: PlayersService,
    private readonly physicsService: PhysicsService,
    private readonly combatService: CombatService,
    private readonly manaService: ManaService,
  ) {}

  /** Forget a stomper's cooldown (they left). */
  forgetPlayer(playerId: string): void {
    this.lastStompAt.delete(playerId);
    this.slams.delete(playerId);
  }

  /** A slam starts where the player is now. A later start replaces it. */
  startSlam(playerId: string, now = Date.now()): void {
    const from = this.physicsService.getPositionAt(playerId, now);
    if (from) this.slams.set(playerId, { y: from.y, at: now });
  }

  /** False if refused: wrong role, cooldown, not enough mana, dead or shielded. */
  async stomp(roomId: string, stomper: ShooterIdentity, server: Server, now = Date.now()): Promise<boolean> {
    const slam = this.slams.get(stomper.id);
    this.slams.delete(stomper.id); // each start counts for one landing
    if (this.onCooldown(stomper.id, now)) return false;

    const players = await this.playersService.getAllPlayersFromRoom(roomId);
    const self = players[stomper.id];
    if (!self || self.role !== 'stomper' || self.isDead || self.shieldUp) return false;

    // Checked again: another stomp may have landed while we awaited the players.
    // A refused spend tells the client its real mana.
    if (this.onCooldown(stomper.id, now)) return false;
    if (!this.manaService.spend(roomId, stomper.id, STOMP_MANA_COST, server, { activity: true, isBot: stomper.isBot }, now)) {
      return false;
    }
    this.lastStompAt.set(stomper.id, now);

    const level = this.combatService.levelOf(stomper.id);
    const radius = STOMP_RADIUS * STOMP_LEVEL_RADIUS[level];
    const { x, y, z } = self.position;
    const drop = slam && now - slam.at <= SLAM_MAX_MS ? slam.y - y : 0;
    const power = distancePower(drop);
    // Before the damage, so everyone sees the slam and then what it did.
    server.to(roomId).emit('stomped', { id: stomper.id, point: { x, y: y - PLAYER_HEIGHT, z }, radius, power });

    await this.combatService.resolveExplosion({
      roomId,
      caster: { ...stomper, team: self.team },
      center: self.position.clone().setY(y - PLAYER_HITBOX_Y_OFFSET),
      directTargetId: null,
      server,
      players,
      radiusScale: radius / EXPLOSION_RADIUS,
      baseDamage: (fraction) => stompDamage(fraction, level),
      damageScale: power, // the level is already in stompDamage
      throughCover: true,
      sparesCaster: true,
      killStyle: killStyle('stomper', drop),
    });
    return true;
  }

  private onCooldown(playerId: string, now: number): boolean {
    const last = this.lastStompAt.get(playerId);
    return last !== undefined && now - last < STOMP_COOLDOWN_MS - STOMP_COOLDOWN_SLACK_MS;
  }
}
