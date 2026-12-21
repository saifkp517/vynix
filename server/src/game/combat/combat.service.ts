import { Injectable } from '@nestjs/common';
import { POISON_DAMAGE } from '../../../../shared/potions';
import { sameTeam, type Team, type TeamScores } from '../../../../shared/teams';
import { PotionsService } from './potions.service';
import { ManaService } from './mana.service';
import { shieldBlockGain } from '../../../../shared/mana';
import { LEVEL_2_STREAK, LEVEL_BLAST_RADIUS, LEVEL_DAMAGE, LEVEL_REGEN, levelForStreak, type StreakLevel } from '../../../../shared/levels';
import { POINTS, assistersFor, killBonuses, pickKing, pointsFor, type KillStyle, type ScoreReason } from '../../../../shared/scoring';
import { Vector3 } from 'three';
import { Server } from 'socket.io';
// Shot diagnostics (disabled) — see the block below.
// import { appendFileSync } from 'fs';
// import { join } from 'path';

import { RedisService } from '../redis/redis.service';
import { PlayersService } from '../players/players.service';
import { PhysicsService } from '../physics/physics.service';
import { type Player, type ShooterIdentity, PLAYER_HITBOX_Y_OFFSET } from '../players/players.types';
import { EXPLOSION_RADIUS } from '../../../../shared/fireball';
import {
  DIRECT_HIT_DAMAGE,
  explosionDamage,
  knockbackImpulse,
} from './explosion';

const RESPAWN_DELAY_MS = 5000;

/** A player's health after an explosion, and whether it took them out. */
export interface ExplosionHit {
  id: string;
  damage: number;
}

export interface ExplosionResult {
  /** Players that took damage (the caster never appears here). */
  hits: ExplosionHit[];
  /** Everyone pushed by the blast, the caster included. */
  knockbacks: { id: string; impulse: Vector3 }[];
  /** Shielded players that absorbed the blast. */
  blocked: string[];
}

// Regen: once a player or bot has gone this long without taking a hit, heal
// them 1hp/100ms (10hp/sec) until back to full health, so it reads as a
// smooth climb rather than a stepped one. Reset by any hit (see `lastHitAt`
// stamp in resolveExplosion). Each tick emits twice: a targeted `healthRegen`
// (server.to a single socket, drives that player's own HUD; bots have no
// socket so they get none) plus a roomwide
// `playerHealthChanged` (drives everyone else's health-bar overlay for that
// player). Cost is bounded by how many players and bots are actively mid-heal
// at once, not room size — but at 10 ticks/sec per healer, each now fanned
// out to every socket in the room, this is the priciest event in the
// codebase; if that ever matters (many concurrent healers), switch to one
// `healthRegenStart` event + client-side local tween instead of ticking the
// network every 100ms.
const REGEN_IDLE_MS = 10_000;
const REGEN_TICK_MS = 100;
const REGEN_AMOUNT = 1;
const MAX_HEALTH = 100;

// Shield: held up for as long as the player wants, no timer or cooldown, and
// free to hold. Each blast it blocks EARNS mana (shared/mana.ts, see absorbBlock).
// It covers a dome in front of where the player aims, up and down included — blasts arriving from within
// SHIELD_HALF_ARC_RAD of their facing direction are blocked, anything from
// the sides or behind still lands. The cost is that a shielded player can't
// cast; FireballService enforces that, not just the client.
const SHIELD_HALF_ARC_RAD = Math.PI / 3; // 120° across, every way
const SHIELD_MIN_DOT = Math.cos(SHIELD_HALF_ARC_RAD);

/**
 * Whether a blast (or shot) from `shotOrigin` hits the front of a shield held by a
 * player at `targetPos` (eye level) facing `facing`. Measured in 3D from the body's
 * centre: a level shield doesn't stop a blast from overhead, aiming up at it does.
 */
export function shieldBlocks(targetPos: Vector3, facing: Vector3, shotOrigin: Vector3): boolean {
  const tx = shotOrigin.x - targetPos.x;
  const ty = shotOrigin.y - (targetPos.y - PLAYER_HITBOX_Y_OFFSET);
  const tz = shotOrigin.z - targetPos.z;
  const fLen = facing.length();
  const tLen = Math.hypot(tx, ty, tz);
  if (fLen < 1e-6 || tLen < 1e-6) return true; // no usable direction — give the shield the benefit
  return (facing.x * tx + facing.y * ty + facing.z * tz) / (fLen * tLen) >= SHIELD_MIN_DOT;
}

@Injectable()
export class CombatService {
  private readonly regenIntervals = new Map<string, NodeJS.Timeout>();
  // Kills in a row without dying, per player (socket id / bot id). Kept in
  // memory: a server restart resets everyone to level 1, which is fine.
  private readonly streaks = new Map<string, number>();
  private regenTickCount = 0;

  // Each room's king (top of the scoreboard, see pickKing).
  private readonly kings = new Map<string, string>();

  /** The room's king, or null while nobody has a kill. */
  kingOf(roomId: string): { id: string } | null {
    const id = this.kings.get(roomId);
    return id ? { id } : null;
  }

  /** Re-reads the scoreboard and announces a new king. `leftId` is a player on their way out. */
  private async updateKing(roomId: string, server: Server, leftId?: string): Promise<void> {
    const room = await this.playersService.getAllPlayersFromRoom(roomId);
    const current = this.kings.get(roomId) ?? null;
    const best = pickKing(
      Object.entries(room)
        .filter(([id]) => id !== leftId)
        .map(([id, p]) => ({ id, score: p.score ?? 0, kills: p.kills })),
      current,
    );
    if (best === current) return;
    if (best) this.kings.set(roomId, best);
    else this.kings.delete(roomId);
    server.to(roomId).emit('kingChanged', { id: best });
  }

  // Points per team in rooms played in teams. Kept here rather than added up
  // from the players: someone who leaves takes their own score with them.
  private readonly teamScores = new Map<string, TeamScores>();

  /** The match in this room is played in teams: both start at 0. */
  startTeams(roomId: string, server: Server): void {
    this.teamScores.set(roomId, { blue: 0, orange: 0 });
    server.to(roomId).emit('teamScores', this.teamScoresOf(roomId));
  }

  /** Undefined unless a match in teams is running. */
  teamScoresOf(roomId: string): TeamScores | undefined {
    const scores = this.teamScores.get(roomId);
    return scores && { ...scores };
  }

  private addTeamPoints(roomId: string, earned: { team?: Team; points: number }[], server: Server): void {
    const scores = this.teamScores.get(roomId);
    if (!scores) return;
    for (const { team, points } of earned) if (team) scores[team] += points;
    server.to(roomId).emit('teamScores', { ...scores });
  }

  levelOf(playerId: string): StreakLevel {
    return levelForStreak(this.streaks.get(playerId) ?? 0);
  }

  /** Levels above 1 among `playerIds`, for a player who just joined. */
  levelsFor(playerIds: string[]): { id: string; level: StreakLevel }[] {
    return playerIds.map((id) => ({ id, level: this.levelOf(id) })).filter((l) => l.level > 1);
  }

  // Who hit each player and when (victim id -> attacker id -> ms), for assists.
  // Cleared when the victim dies.
  private readonly recentHits = new Map<string, Map<string, number>>();

  forgetPlayer(playerId: string, server?: Server): void {
    this.streaks.delete(playerId);
    for (const healing of this.healing.values()) healing.delete(playerId);
    if (server) {
      for (const [roomId, kingId] of this.kings) {
        if (kingId === playerId) void this.updateKing(roomId, server, playerId);
      }
    }
    this.recentHits.delete(playerId);
    for (const hits of this.recentHits.values()) hits.delete(playerId);
  }

  private noteHit(victimId: string, attackerId: string): void {
    let hits = this.recentHits.get(victimId);
    if (!hits) this.recentHits.set(victimId, (hits = new Map()));
    hits.set(attackerId, Date.now());
  }

  private setStreak(roomId: string, playerId: string, streak: number, username: string, server: Server): void {
    const before = this.levelOf(playerId);
    this.streaks.set(playerId, streak);
    const level = this.levelOf(playerId);
    if (level !== before) server.to(roomId).emit('playerLevel', { id: playerId, level, username });
  }

  /** Kill bookkeeping: the killer's streak grows (bounty on a level 3), the victim's resets. */
  private recordKill(roomId: string, killer: ShooterIdentity, victimId: string, victimName: string, server: Server): void {
    const victimLevel = this.levelOf(victimId);
    this.setStreak(roomId, victimId, 0, victimName, server);
    if (killer.id === victimId) return;
    let streak = (this.streaks.get(killer.id) ?? 0) + 1;
    if (victimLevel === 3) streak = Math.max(streak, LEVEL_2_STREAK);
    this.setStreak(roomId, killer.id, streak, killer.username, server);
  }

  constructor(
    private readonly redisService: RedisService,
    private readonly playersService: PlayersService,
    private readonly physicsService: PhysicsService,
    private readonly potionsService: PotionsService,
    private readonly manaService: ManaService,
  ) {}

  // Players regenerating right now, per room; drives everyone's heal glow.
  private readonly healing = new Map<string, Set<string>>();

  private playerKey(roomId: string, socketId: string) {
    return `player:${roomId}:${socketId}`;
  }

  /** Starts this room's regen tick. No-op if already running. */
  startRegen(roomId: string, server: Server): void {
    if (this.regenIntervals.has(roomId)) return;

    const interval = setInterval(() => {
      this.tickRegen(roomId, server).catch((err) =>
        console.error(`[Regen] tickRegen(${roomId}) threw:`, err),
      );
    }, REGEN_TICK_MS);

    this.regenIntervals.set(roomId, interval);
  }

  stopRegen(roomId: string): void {
    const interval = this.regenIntervals.get(roomId);
    if (interval) {
      clearInterval(interval);
      this.regenIntervals.delete(roomId);
    }
  }

  /** Drops everything kept for a removed room. */
  stopRoom(roomId: string): void {
    this.stopRegen(roomId);
    this.kings.delete(roomId);
    this.teamScores.delete(roomId);
    this.healing.delete(roomId);
  }

  private async tickRegen(roomId: string, server: Server): Promise<void> {
    const players = await this.playersService.getAllPlayersFromRoom(roomId);
    const now = Date.now();
    await this.tickPoison(roomId, players, server);
    const tick = ++this.regenTickCount;
    let healing = this.healing.get(roomId);
    if (!healing) this.healing.set(roomId, (healing = new Set()));
    const healingNow = new Set<string>();

    for (const [playerId, player] of Object.entries(players)) {
      // Bots heal like players: same delay, rate and level scaling.
      if (player.isDead) continue;
      if (player.health >= MAX_HEALTH) continue;
      const regen = LEVEL_REGEN[this.levelOf(playerId)];
      // Higher levels also start healing sooner after a hit.
      if (now - player.lastHitAt < REGEN_IDLE_MS / regen) continue;
      healingNow.add(playerId);
      // 1.5x heals 2 and 1 on alternate ticks; 2x heals 2 every tick.
      const amount = Math.floor(REGEN_AMOUNT * regen + (tick % 2 === 0 ? 0.5 : 0));

      // One atomic step in Redis: a hit that lands after the read above, a
      // death or a respawn is never overwritten, a dead player gets nothing
      // and health never goes past MAX_HEALTH.
      const newHealth = await this.redisService.healIfAlive(this.playerKey(roomId, playerId), amount, MAX_HEALTH);
      if (newHealth < 0) {
        healingNow.delete(playerId);
        continue;
      }

      if (!player.isBot) server.to(playerId).emit('healthRegen', { id: playerId, health: newHealth });
      // Roomwide copy so everyone's health-bar overlay for this player
      // ticks up too, not just their own HUD.
      server.to(roomId).emit('playerHealthChanged', { id: playerId, health: newHealth });
      if (newHealth >= MAX_HEALTH) healingNow.delete(playerId);
    }

    // The room was removed while this tick was running: leave nothing behind
    // (room numbers are reused, a stale glow would show in the next match).
    if (!this.regenIntervals.has(roomId)) {
      this.healing.delete(roomId);
      return;
    }

    // Tell everyone when a player starts or stops regenerating (glow on/off).
    for (const id of healingNow) if (!healing.has(id)) server.to(roomId).emit('playerRegen', { id, on: true });
    for (const id of healing) if (!healingNow.has(id)) server.to(roomId).emit('playerRegen', { id, on: false });
    this.healing.set(roomId, healingNow);
  }

  /**
   * The poison damage due now (on the regen tick's beat). It goes through
   * shields, and a kill is the last poisoner's. The victim hears it as
   * 'healthRegen', which only sets their health bar: no impact or screen flash.
   */
  private async tickPoison(roomId: string, players: Record<string, Player>, server: Server): Promise<void> {
    // Every write is issued before anything is awaited: whoever leaves after
    // this is deleted after it, so no ghost player is written back to Redis.
    const ticks = this.potionsService.takeDuePoison(roomId).flatMap(({ victimId, poison }) => {
      const player = players[victimId];
      if (!player || player.isDead || !players[poison.by.id] || this.potionsService.isInvincible(victimId)) return [];
      const key = this.playerKey(roomId, victimId);
      const written = Promise.all([
        this.redisService.hIncrBy(key, 'health', -POISON_DAMAGE),
        this.redisService.hSet(key, { lastHitAt: String(Date.now()) }),
      ]);
      return [{ victimId, poison, player, key, written }];
    });

    for (const { victimId, poison, player, key, written } of ticks) {
      const health = Math.max(0, (await written)[0]);
      this.manaService.noteHit(roomId, victimId);
      this.noteHit(victimId, poison.by.id);
      if (!player.isBot) server.to(victimId).emit('healthRegen', { id: victimId, health });
      server.to(roomId).emit('poisonTick', { id: victimId, damage: POISON_DAMAGE });
      server.to(roomId).emit('playerHealthChanged', { id: victimId, health });
      if (health <= 0) {
        await this.tryKill({ key, roomId, playerId: victimId, player, shooter: poison.by, server, style: null });
      }
    }
  }

  /** Players regenerating right now, for someone joining mid-match. */
  healingIn(roomId: string): string[] {
    return [...(this.healing.get(roomId) ?? [])];
  }

  /**
   * Raises or lowers a player's shield. Broadcasts `shieldChanged` roomwide
   * so every client (the holder included) renders the arc. Dead players
   * can't raise it.
   */
  async setShield(
    roomId: string,
    playerId: string,
    up: boolean,
    server: Server,
  ): Promise<void> {
    const player = await this.playersService.getPlayerFromRoom(roomId, playerId);
    if (!player) return;
    if (up && player.isDead) return;
    if (player.shieldUp === up) return;

    await this.redisService.hSet(this.playerKey(roomId, playerId), {
      shieldUp: up ? 'true' : 'false',
    });
    server.to(roomId).emit('shieldChanged', { id: playerId, up });
  }

  /**
   * Applies a blast at `center` (a fireball detonating or a stomp):
   * damage and knockback to every player inside its radius (EXPLOSION_RADIUS, scaled),
   * and the events that go with them.
   *
   * - The caster takes no damage but is pushed like anyone else (rocket jumps).
   * - A blast whose line to a target's centre is blocked by terrain or a trunk
   *   does nothing to that target (the struck player is exempt: the fireball
   *   reached them).
   * - A raised shield facing the blast absorbs both damage and knockback and
   *   tells its owner with `hitBlocked`.
   * - The caster's teammates are neither hurt nor pushed.
   * - An invincible player is pushed but takes no damage and isn't poisoned.
   * - A damaging hit from someone with the poison potion poisons the target.
   * - `directTargetId` is the player the fireball itself struck; they take the
   *   direct-hit bonus.
   */
  async resolveExplosion(params: {
    roomId: string;
    caster: ShooterIdentity;
    center: Vector3;
    directTargetId: string | null;
    server: Server;
    players?: Record<string, Player>;
    /** Overrides the caster's level blast size (stomps have their own). */
    radiusScale?: number;
    /** Multiplies the blast size on top of that (a fireball that flew far). */
    reach?: number;
    /** Overrides the caster's level damage multiplier (stomps have their own). */
    damageScale?: number;
    /** Damage by distance, 0 (centre) to 1 (edge of the blast), before levels; absent for the fireball's own. */
    baseDamage?: (fraction: number) => number;
    /** Terrain and trunks don't stop it (a stomp travels through the ground). */
    throughCover?: boolean;
    /** The caster isn't pushed (a stomper stays planted). */
    sparesCaster?: boolean;
    /** How a kill by this blast scores; without it, a direct hit scores as one and splash earns no bonus. */
    killStyle?: KillStyle;
  }): Promise<ExplosionResult> {
    const { roomId, caster, center, directTargetId, server } = params;
    const players = params.players ?? (await this.playersService.getAllPlayersFromRoom(roomId));
    const result: ExplosionResult = { hits: [], knockbacks: [], blocked: [] };
    const casterLevel = this.levelOf(caster.id);
    const radiusScale = (params.radiusScale ?? LEVEL_BLAST_RADIUS[casterLevel]) * (params.reach ?? 1);
    const damageScale = params.damageScale ?? LEVEL_DAMAGE[casterLevel];

    for (const [playerId, player] of Object.entries(players)) {
      if (player.isDead) continue;
      if (params.sparesCaster && playerId === caster.id) continue;
      if (playerId !== caster.id && sameTeam(caster.team, player.team)) continue;

      const targetCenter = new Vector3(
        player.position.x,
        player.position.y - PLAYER_HITBOX_Y_OFFSET,
        player.position.z,
      );
      const distance = center.distanceTo(targetCenter);
      if (distance > EXPLOSION_RADIUS * radiusScale) continue;
      // Falloff is computed on the normal-size blast, so a bigger blast stretches it.
      const scaledDistance = distance / radiusScale;

      const isDirect = playerId === directTargetId;
      if (!isDirect && !params.throughCover && distance > 1e-4) {
        const toTarget = targetCenter.clone().sub(center).divideScalar(distance);
        if (this.physicsService.isPathOccluded(center, toTarget, distance)) continue;
      }

      const base = params.baseDamage
        ? params.baseDamage(scaledDistance / EXPLOSION_RADIUS)
        : isDirect
          ? DIRECT_HIT_DAMAGE
          : explosionDamage(scaledDistance);
      const damage = Math.round(base * damageScale);

      if (playerId !== caster.id && player.shieldUp && shieldBlocks(player.position, player.cameraDirection, center)) {
        result.blocked.push(playerId);
        server.to(playerId).emit('hitBlocked', { rayOrigin: center });
        // Everyone sees that shield flash; the caster also gets a "blocked" marker.
        server.to(roomId).emit('shieldHit', { id: playerId, by: caster.id });
        this.absorbBlock(roomId, playerId, damage, server);
        continue;
      }

      result.knockbacks.push({ id: playerId, impulse: knockbackImpulse(center, targetCenter, radiusScale) });

      if (playerId === caster.id) continue; // no self-damage
      if (this.potionsService.isInvincible(playerId)) continue;

      result.hits.push({ id: playerId, damage });
    }

    for (const { id, impulse } of result.knockbacks) {
      const target = players[id];
      if (target?.isBot) this.queueKnockback(id, impulse);
      else server.to(id).emit('knockback', { impulse: { x: impulse.x, y: impulse.y, z: impulse.z } });
    }

    for (const { id: playerId, damage } of result.hits) {
      const player = players[playerId];
      const key = this.playerKey(roomId, playerId);
      const newHealth = Math.max(0, await this.redisService.hIncrBy(key, 'health', -damage));
      // Any hit restarts the idle window before health regenerates.
      await this.redisService.hSet(key, { lastHitAt: String(Date.now()) });
      this.manaService.noteHit(roomId, playerId);
      if (caster.id !== playerId) this.noteHit(playerId, caster.id);

      // Health is authoritative from here on: the client takes this number as is.
      server.to(playerId).emit('hit', { rayOrigin: center, health: newHealth });
      server.to(roomId).emit('playerHitReaction', { targetId: playerId });
      server.to(roomId).emit('playerHealthChanged', { id: playerId, health: newHealth });

      if (newHealth > 0 && damage > 0) this.potionsService.poisonOnHit(roomId, playerId, caster, server);

      const killed =
        newHealth <= 0 &&
        (await this.tryKill({
          key, roomId, playerId, player, shooter: caster, server,
          style: params.killStyle ?? (playerId === directTargetId ? 'directHit' : null),
        }));
      // Confirms the hit to the caster: drives the crosshair hit marker (a
      // distinct one when the hit killed).
      if (!caster.isBot) server.to(caster.id).emit('youHit', { targetId: playerId, damage, killed });
    }

    return result;
  }

  /** A raised shield blocked a blast that would have dealt `damage`: the blocker earns mana for it. */
  private absorbBlock(roomId: string, playerId: string, damage: number, server: Server): void {
    this.manaService.blockHit(roomId, playerId, shieldBlockGain(damage), server);
  }

  // Impulses queued for bots (which have no socket to receive 'knockback');
  // BotsService drains them on its tick.
  private readonly botKnockbacks = new Map<string, Vector3>();

  queueKnockback(botId: string, impulse: Vector3): void {
    const queued = this.botKnockbacks.get(botId);
    if (queued) queued.add(impulse);
    else this.botKnockbacks.set(botId, impulse.clone());
  }

  /** Takes (and clears) the impulse queued for a bot, or null. */
  takeKnockback(botId: string): Vector3 | null {
    const impulse = this.botKnockbacks.get(botId) ?? null;
    this.botKnockbacks.delete(botId);
    return impulse;
  }

  private async tryKill({
    key,
    roomId,
    playerId,
    player,
    shooter,
    server,
    style,
  }: {
    key: string;
    roomId: string;
    playerId: string;
    player: Pick<Player, 'username' | 'position'>;
    shooter: ShooterIdentity;
    style: KillStyle | null;
    server: Server;
  }): Promise<boolean> {
    const MAX_RETRIES = 3;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      await this.redisService.watch(key);

      const isDeadStr = await this.redisService.hGet(key, 'isDead');

      if (isDeadStr === 'true') {
        await this.redisService.unwatch();
        return false; // another concurrent blast already claimed the kill
      }

      // Scoring, decided before anything changes: whether the victim was #1
      // and level 3, the kill's style, and who gets an assist.
      const room = await this.playersService.getAllPlayersFromRoom(roomId);
      // Read before recordKill resets the victim's streak: it also sizes their drop.
      const victimLevel = this.levelOf(playerId);
      const bonuses = killBonuses({
        king: this.kings.get(roomId) === playerId,
        victimLevel,
        style,
      });
      const killPoints = pointsFor(bonuses);
      const assisters = assistersFor(this.recentHits.get(playerId) ?? new Map(), shooter.id, playerId, Date.now())
        .filter((id) => room[id]);

      // Mark dead and increment shooter's kill + victim's death in one transaction
      const multi = this.redisService.multi();
      multi.hincrby(this.playerKey(roomId, shooter.id), 'score', killPoints);
      for (const id of assisters) {
        multi.hincrby(this.playerKey(roomId, id), 'assists', 1);
        multi.hincrby(this.playerKey(roomId, id), 'score', POINTS.assist);
      }
      multi.hset(key, 'isDead', 'true');
      multi.hset(key, 'shieldUp', 'false');
      multi.hincrby(
        this.playerKey(roomId, shooter.id),
        'kills',
        1,
      );
      multi.hincrby(key, 'deaths', 1);

      const result = await multi.exec();

      if (result === null) {
        // WATCH was triggered — another write won the race; retry
        continue;
      }

      // This caller won — emit death events. Deliberately NOT removing the
      // victim from the spatial grid here: grid membership only drives
      // playerMoved broadcast fan-out (see MovementService.move),
      // not hit detection, and removing them stops the killer's movement
      // updates from reaching the corpse — freezing KillCam on the client
      // mid-chase. Leaving their stale grid entry in place keeps them
      // receiving nearby updates until they move again post-respawn, at
      // which point updatePlayerCell relocates/refreshes it naturally.

      server.to(playerId).emit('youDied', { message: 'You are dead!' });
      this.recentHits.delete(playerId);
      const scoreOf = (id: string, gained: number) => (room[id]?.score ?? 0) + gained;
      server.to(roomId).emit('playerDead', {
        killerSocketId: shooter.id,
        victimSocketId: playerId,
        killerName: shooter.username,
        victimName: player.username,
        killerScore: scoreOf(shooter.id, killPoints),
        bonuses,
        assisters: assisters.map((id) => ({
          id,
          name: room[id].username,
          score: scoreOf(id, POINTS.assist),
          assists: (room[id].assists ?? 0) + 1,
        })),
      });
      if (!shooter.isBot) {
        const reasons: ScoreReason[] = ['kill', ...bonuses];
        server.to(shooter.id).emit('scored', { reasons, points: killPoints });
      }
      for (const id of assisters) {
        if (!room[id].isBot) server.to(id).emit('scored', { reasons: ['assist'], points: POINTS.assist });
      }

      this.addTeamPoints(
        roomId,
        [
          { team: shooter.team, points: killPoints },
          ...assisters.map((id) => ({ team: room[id].team, points: POINTS.assist })),
        ],
        server,
      );
      this.recordKill(roomId, shooter, playerId, player.username, server);
      this.potionsService.onDeath(roomId, playerId, victimLevel, player.position, server);
      await this.updateKing(roomId, server);
      this.scheduleRespawn(key, roomId, playerId, server);
      return true;
    }
    return false;
  }

  private scheduleRespawn(
    key: string,
    roomId: string,
    playerId: string,
    server: Server,
  ): void {
    setTimeout(async () => {
      try {
        // Guard: skip if the player already reconnected or game ended
        const currentIsDead = await this.redisService.hGet(key, 'isDead');
        if (currentIsDead !== 'true') return;

        const player = await this.playersService.getPlayerFromRoom(roomId, playerId);
        // The player's own client stands them there too ('playerRespawned').
        const newPos = player?.isBot && !player.team
          ? await this.physicsService.getSpawnPosition(roomId)
          : await this.physicsService.getRespawnPosition(roomId, playerId, player?.team);

        await this.redisService.hSet(key, {
          isDead: 'false',
          health: String(100),
          position: JSON.stringify(newPos),
          lastHitAt: String(Date.now()),
        });

        this.manaService.reset(roomId, playerId, server);
        server.to(playerId).emit('spawnPoint', newPos);
        server.to(roomId).emit('playerRespawned', {
          id: playerId,
          position: newPos,
          health: MAX_HEALTH,
        });
      } catch (err) {
        console.error(`[Combat] Respawn failed for ${playerId}:`, err);
      }
    }, RESPAWN_DELAY_MS);
  }
}
