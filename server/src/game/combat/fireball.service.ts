import { sameTeam } from '../../../../shared/teams';
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Vector3 } from 'three';
import { Server } from 'socket.io';

import { PlayersService } from '../players/players.service';
import { PhysicsService } from '../physics/physics.service';
import { CombatService } from './combat.service';
import { ManaService } from './mana.service';
import {
  type ShooterIdentity,
  type Player,
  PLAYER_HITBOX_RADIUS,
  PLAYER_HITBOX_Y_OFFSET,
  PLAYER_RADIUS,
} from '../players/players.types';
import {
  FIREBALL_COOLDOWN_MS,
  FIREBALL_MAX_LIFE_S,
  FIREBALL_RADIUS,
  FIREBALL_SPEED,
  fireballPositionAt,
} from '../../../../shared/fireball';
import { distancePower, fireballDamagePower } from '../../../../shared/distancePower';
import { killStyle } from '../../../../shared/scoring';
import { FIREBALL_MANA_COST } from '../../../../shared/mana';

/** Simulation rate of in-flight fireballs. */
export const FIREBALL_TICK_MS = 33;

// Network jitter allowance on the cooldown: two casts a hair under
// FIREBALL_COOLDOWN_MS apart (packets bunched up in transit) still count.
export const FIREBALL_COOLDOWN_SLACK_MS = 60;

// A cast's origin (the caster's orb) must be this close to where the server
// last saw the caster; anything farther is pulled back onto that sphere. It is
// generous because the client's position runs ahead of the server's by the
// network delay, and a ball moves ~36 units/s.
export const FIREBALL_MAX_ORIGIN_DISTANCE = 8;

// Latency compensation, part 1: a real caster's fireball is advanced by half
// their round trip when the cast arrives, so it is where they already see it.
const FIREBALL_FAST_FORWARD_MAX_MS = 125;
const FIREBALL_DEFAULT_RTT_MS = 100; // until the first ping report arrives

// Part 2: the direct-hit test (only) is rewound the way shots used to be: the
// caster sees other players about rtt + remote-smoothing in the past. The
// rewind fades to nothing over the fireball's first FIREBALL_REWIND_FADE_S, so
// a fireball that has been flying a while is tested against live positions and
// nobody is hit by something that has long since left their screen.
const FIREBALL_REWIND_SMOOTHING_MS = 100;
const FIREBALL_REWIND_MAX_MS = 250;
const FIREBALL_REWIND_FADE_S = 0.4;

export interface CastRequest {
  roomId: string;
  origin: { x: number; y: number; z: number };
  direction: { x: number; y: number; z: number };
  /** Caster-generated id echoed back so they can match their predicted fireball. */
  clientId?: string;
}

interface ActiveFireball {
  id: string;
  clientId: string | null;
  roomId: string;
  caster: ShooterIdentity;
  origin: Vector3;
  v0: Vector3;
  /** Wall-clock time the cast was accepted. */
  startedAt: number;
  /** Seconds of flight already credited at startedAt (the latency fast-forward). */
  headStartS: number;
  /** Flight time up to which the path has been collision-tested. */
  testedAgeS: number;
  rewindMs: number;
}

const finite3 = (v: unknown): v is { x: number; y: number; z: number } =>
  !!v &&
  Number.isFinite((v as any).x) &&
  Number.isFinite((v as any).y) &&
  Number.isFinite((v as any).z);

/**
 * Server-authoritative fireballs: accepts casts (cooldown, mana, shield and death
 * checks), flies each fireball on a fixed tick with swept collision tests,
 * and hands the detonation to CombatService.resolveExplosion.
 */
@Injectable()
export class FireballService implements OnModuleDestroy {
  private readonly active = new Map<string, ActiveFireball>();
  private readonly lastCastAt = new Map<string, number>();
  private interval: NodeJS.Timeout | null = null;
  private ticking = false;
  private server: Server | null = null;
  private nextId = 1;

  constructor(
    private readonly playersService: PlayersService,
    private readonly physicsService: PhysicsService,
    private readonly combatService: CombatService,
    private readonly manaService: ManaService,
  ) {}

  onModuleDestroy(): void {
    this.stopTicking();
  }

  /** Drops a removed room's fireballs in flight. */
  stopRoom(roomId: string): void {
    for (const [id, fireball] of this.active) if (fireball.roomId === roomId) this.active.delete(id);
  }

  /** Forget a caster's cooldown (they left). */
  forgetCaster(casterId: string): void {
    this.lastCastAt.delete(casterId);
  }

  /** Milliseconds until `casterId` may cast again (0 when ready). */
  cooldownRemainingMs(casterId: string, now = Date.now()): number {
    const last = this.lastCastAt.get(casterId);
    if (last === undefined) return 0;
    return Math.max(0, last + FIREBALL_COOLDOWN_MS - FIREBALL_COOLDOWN_SLACK_MS - now);
  }

  /**
   * Accepts or rejects a cast. Returns the new fireball's id, or null if it
   * was refused (cooldown, not enough mana, wrong role, dead or shielded caster, malformed input).
   */
  async castFireball(
    caster: ShooterIdentity,
    request: CastRequest,
    server: Server,
    now = Date.now(),
  ): Promise<string | null> {
    if (!request || !finite3(request.origin) || !finite3(request.direction)) return null;

    if (this.cooldownRemainingMs(caster.id, now) > 0) return null;
    if (!this.manaService.canSpend(caster.id, FIREBALL_MANA_COST, now)) {
      this.manaService.resync(caster.id, server, now); // the client guessed wrong: catch it up
      return null;
    }

    const player = await this.playersService.getPlayerFromRoom(request.roomId, caster.id);
    if (!player || player.role === 'stomper' || player.isDead || player.shieldUp) return null;

    const direction = new Vector3(request.direction.x, request.direction.y, request.direction.z);
    if (direction.lengthSq() < 1e-8) return null;
    direction.normalize();

    // Keep the origin near where the caster really is.
    const origin = new Vector3(request.origin.x, request.origin.y, request.origin.z);
    const offset = origin.clone().sub(player.position);
    if (offset.length() > FIREBALL_MAX_ORIGIN_DISTANCE) {
      origin.copy(player.position).addScaledVector(offset.normalize(), FIREBALL_MAX_ORIGIN_DISTANCE);
    }

    // Re-checked here: another cast may have spent the mana while we awaited the player.
    if (!this.manaService.spend(request.roomId, caster.id, FIREBALL_MANA_COST, server, { activity: true, isBot: caster.isBot }, now)) {
      return null;
    }
    this.lastCastAt.set(caster.id, now);
    this.server = server;

    const rtt = caster.rttMs ?? FIREBALL_DEFAULT_RTT_MS;
    const headStartS = caster.isBot ? 0 : Math.min(FIREBALL_FAST_FORWARD_MAX_MS, rtt / 2) / 1000;
    const rewindMs = caster.isBot
      ? 0
      : Math.min(FIREBALL_REWIND_MAX_MS, rtt + FIREBALL_REWIND_SMOOTHING_MS);

    const id = `fb${this.nextId++}`;
    const fireball: ActiveFireball = {
      id,
      clientId: typeof request.clientId === 'string' ? request.clientId.slice(0, 40) : null,
      roomId: request.roomId,
      caster: { id: caster.id, username: caster.username, isBot: caster.isBot, rttMs: caster.rttMs, team: player.team },
      origin,
      v0: direction.clone().multiplyScalar(FIREBALL_SPEED),
      startedAt: now,
      headStartS,
      testedAgeS: 0,
      rewindMs,
    };
    this.active.set(id, fireball);

    server.to(request.roomId).emit('fireballSpawned', {
      id,
      clientId: fireball.clientId,
      casterId: caster.id,
      origin: { x: origin.x, y: origin.y, z: origin.z },
      velocity: { x: fireball.v0.x, y: fireball.v0.y, z: fireball.v0.z },
      // Seconds of flight already elapsed when this was sent: remote clients
      // start their copy that far along instead of syncing clocks.
      age: headStartS,
      t: now,
    });

    this.startTicking();
    return id;
  }

  // ── Simulation ───────────────────────────────────────────────────────────────

  private startTicking(): void {
    if (this.interval) return;
    this.interval = setInterval(() => {
      if (this.ticking) return; // the previous tick (Redis round trips) is still running
      this.ticking = true;
      this.tick()
        .catch((err) => console.error('[Fireball] tick threw:', err))
        .finally(() => {
          this.ticking = false;
        });
    }, FIREBALL_TICK_MS);
  }

  private stopTicking(): void {
    if (this.interval) clearInterval(this.interval);
    this.interval = null;
  }

  /** Advances every fireball to the present. Exposed for tests. */
  async tick(now = Date.now()): Promise<void> {
    if (this.active.size === 0) {
      this.stopTicking();
      return;
    }
    if (!this.server) return;

    const byRoom = new Map<string, ActiveFireball[]>();
    for (const fireball of this.active.values()) {
      const list = byRoom.get(fireball.roomId);
      if (list) list.push(fireball);
      else byRoom.set(fireball.roomId, [fireball]);
    }

    for (const [roomId, fireballs] of byRoom) {
      const players = await this.playersService.getAllPlayersFromRoom(roomId);
      for (const fireball of fireballs) {
        if (!this.active.has(fireball.id)) continue;
        await this.stepFireball(fireball, players, now);
      }
    }
  }

  private async stepFireball(fireball: ActiveFireball, players: Record<string, Player>, now: number): Promise<void> {
    const server = this.server!;
    const ageNow = Math.min(FIREBALL_MAX_LIFE_S, fireball.headStartS + (now - fireball.startedAt) / 1000);
    const from = fireballPositionAt(fireball.origin, fireball.v0, fireball.testedAgeS, new Vector3());
    const to = fireballPositionAt(fireball.origin, fireball.v0, ageNow, new Vector3());
    fireball.testedAgeS = ageNow;

    const segment = to.clone().sub(from);
    const length = segment.length();
    const expired = ageNow >= FIREBALL_MAX_LIFE_S;

    let hitDistance = Infinity;
    let directTargetId: string | null = null;

    if (length > 1e-6) {
      const direction = segment.clone().divideScalar(length);
      hitDistance = this.physicsService.firstBlockerDistance(from, direction, length);

      // Players: sphere (the fireball) vs the player's capsule, swept along the
      // segment. The rewind fades with the fireball's age (see the constants).
      const rewind = fireball.rewindMs * Math.max(0, 1 - ageNow / FIREBALL_REWIND_FADE_S);
      for (const [playerId, player] of Object.entries(players)) {
        if (playerId === fireball.caster.id || player.isDead) continue;
        if (sameTeam(fireball.caster.team, player.team)) continue; // flies through teammates
        const where =
          (rewind > 0 && this.physicsService.getPositionAt(playerId, now - rewind)) || player.position;
        const center = new Vector3(where.x, where.y - PLAYER_HITBOX_Y_OFFSET, where.z);
        const { hit, distance } = this.physicsService.rayIntersectsVerticalCapsule(
          from,
          direction,
          center,
          PLAYER_RADIUS + FIREBALL_RADIUS,
          PLAYER_HITBOX_RADIUS + FIREBALL_RADIUS,
        );
        if (hit && distance <= length && distance < hitDistance) {
          hitDistance = distance;
          directTargetId = playerId;
        }
      }

      if (hitDistance <= length) {
        // Pull the centre a touch back along the path so a wall hit does not
        // put it inside the wall (and its line to anyone beside it).
        const center = from.clone().addScaledVector(direction, Math.max(0, hitDistance - 0.1));
        this.active.delete(fireball.id);
        await this.detonate(fireball, center, directTargetId, players, server);
        return;
      }
    }

    if (expired) {
      this.active.delete(fireball.id);
      server.to(fireball.roomId).emit('fireballExploded', {
        id: fireball.id,
        point: { x: to.x, y: to.y, z: to.z },
        hits: [],
        fizzled: true,
      });
    }
  }

  private async detonate(
    fireball: ActiveFireball,
    center: Vector3,
    directTargetId: string | null,
    players: Record<string, Player>,
    server: Server,
  ): Promise<void> {
    const flown = fireball.origin.distanceTo(center);
    const reach = distancePower(flown);
    const result = await this.combatService.resolveExplosion({
      roomId: fireball.roomId,
      caster: fireball.caster,
      center,
      directTargetId,
      server,
      players,
      killStyle: killStyle('wizard', flown),
      reach,
      power: fireballDamagePower(flown),
    });
    server.to(fireball.roomId).emit('fireballExploded', {
      id: fireball.id,
      point: { x: center.x, y: center.y, z: center.z },
      hits: result.hits,
      reach,
      // Stopped by a shield and hurt nobody: drawn in the shield's blue.
      blocked: result.blocked.length > 0 && result.hits.length === 0,
    });
  }
}
