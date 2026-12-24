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

import { PlayersService } from '../players/players.service';
import { PhysicsService } from '../physics/physics.service';
import { isSpawnShielded, type Player, type ShooterIdentity, PLAYER_HITBOX_Y_OFFSET } from '../players/players.types';
import { EXPLOSION_RADIUS } from '../../../../shared/fireball';
import {
  DIRECT_HIT_DAMAGE,
  explosionDamage,
  knockbackImpulse,
} from './explosion';
import { shieldBlocks } from '../../../../shared/combat';
import { SPAWN_SHIELD_ENDS_ON_ATTACK, SPAWN_SHIELD_MS, SPAWN_SHIELD_SLACK } from '../../../../shared/spawnShield';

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
// Which blasts it blocks is shieldBlocks in shared/combat.ts: anything from
// the sides or behind still lands. The cost is that a shielded player can't
// cast; FireballService enforces that, not just the client.
export { shieldBlocks };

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

  /** Re-ranks the current lives and announces a new king. `leftId` is a player on their way out. */
  updateKing(roomId: string, server: Server, leftId?: string): void {
    const room = this.playersService.getAllPlayersFromRoom(roomId);
    const current = this.kings.get(roomId) ?? null;
    const best = pickKing(
      Object.entries(room)
        .filter(([id]) => id !== leftId)
        .map(([id, p]) => ({ id, score: p.score ?? 0, kills: p.lifeKills ?? 0 })),
      current,
    );
    if (best === current) return;
    if (best) this.kings.set(roomId, best);
    else this.kings.delete(roomId);
    server.to(roomId).emit('kingChanged', { id: best });
  }

  // Rooms played in teams, and the points everyone there was last told.
  private readonly teamScores = new Map<string, TeamScores>();

  /** The match in this room is played in teams. */
  startTeams(roomId: string, server: Server): void {
    this.teamScores.set(roomId, { blue: 0, orange: 0 });
    server.to(roomId).emit('teamScores', this.teamScoresOf(roomId));
  }

  /**
   * What each team's members have in their current lives, bots and those who
   * dropped but may return included: it falls as well as rises. Undefined
   * unless a match in teams is running.
   */
  teamScoresOf(roomId: string): TeamScores | undefined {
    if (!this.teamScores.has(roomId)) return undefined;
    const scores: TeamScores = { blue: 0, orange: 0 };
    for (const { team, score } of Object.values(this.playersService.getEveryoneInRoom(roomId))) {
      if (team) scores[team] += score ?? 0;
    }
    return scores;
  }

  /** Tells the room its team scores if they changed. After a kill, and after someone left. */
  updateTeamScores(roomId: string, server: Server): void {
    const before = this.teamScores.get(roomId);
    const scores = this.teamScoresOf(roomId);
    if (!before || !scores || (before.blue === scores.blue && before.orange === scores.orange)) return;
    this.teamScores.set(roomId, scores);
    server.to(roomId).emit('teamScores', scores);
  }

  // Told when a life ends in death, while the player still has its score.
  private lifeEnded: (roomId: string, player: Player, by: ShooterIdentity) => void = () => {};
  onLifeEnded(handler: (roomId: string, player: Player, by: ShooterIdentity) => void): void {
    this.lifeEnded = handler;
  }

  levelOf(playerId: string): StreakLevel {
    return levelForStreak(this.streaks.get(playerId) ?? 0);
  }

  /** Levels above 1 among `playerIds`, for a player who just joined. */
  levelsFor(playerIds: string[]): { id: string; level: StreakLevel }[] {
    return playerIds.map((id) => ({ id, level: this.levelOf(id) })).filter((l) => l.level > 1);
  }

  // Who hit each player, when and in which of their lives (victim id -> attacker id), for assists.
  // Cleared when the victim dies.
  private readonly recentHits = new Map<string, Map<string, { at: number; life?: number }>>();

  forgetPlayer(playerId: string, server?: Server): void {
    this.streaks.delete(playerId);
    for (const healing of this.healing.values()) healing.delete(playerId);
    if (server) {
      for (const [roomId, kingId] of this.kings) {
        if (kingId === playerId) this.updateKing(roomId, server, playerId);
      }
    }
    this.recentHits.delete(playerId);
    for (const hits of this.recentHits.values()) hits.delete(playerId);
  }

  /** Someone who dropped a while ago loses their body, not their life: what clung to it goes, the crown too. */
  bodyGone(roomId: string, playerId: string, server: Server): void {
    this.recentHits.delete(playerId);
    this.healing.get(roomId)?.delete(playerId);
    this.updateKing(roomId, server);
  }

  private noteHit(victimId: string, attacker: ShooterIdentity): void {
    let hits = this.recentHits.get(victimId);
    if (!hits) this.recentHits.set(victimId, (hits = new Map()));
    hits.set(attacker.id, { at: Date.now(), life: attacker.life });
  }

  private setStreak(roomId: string, playerId: string, streak: number, username: string, server: Server): void {
    const before = this.levelOf(playerId);
    this.streaks.set(playerId, streak);
    const level = this.levelOf(playerId);
    if (level !== before) server.to(roomId).emit('playerLevel', { id: playerId, level, username });
  }

  /** Kill bookkeeping: the killer's streak grows (bounty on a level 3), the victim's resets. */
  private recordKill(roomId: string, killer: ShooterIdentity, counts: boolean, victimId: string, victimName: string, server: Server): void {
    const victimLevel = this.levelOf(victimId);
    this.setStreak(roomId, victimId, 0, victimName, server);
    if (killer.id === victimId || !counts) return;
    let streak = (this.streaks.get(killer.id) ?? 0) + 1;
    if (victimLevel === 3) streak = Math.max(streak, LEVEL_2_STREAK);
    this.setStreak(roomId, killer.id, streak, killer.username, server);
  }

  constructor(
    private readonly playersService: PlayersService,
    private readonly physicsService: PhysicsService,
    private readonly potionsService: PotionsService,
    private readonly manaService: ManaService,
  ) {}

  // Players regenerating right now, per room; drives everyone's heal glow.
  private readonly healing = new Map<string, Set<string>>();

  /** Starts this room's regen tick. No-op if already running. */
  startRegen(roomId: string, server: Server): void {
    if (this.regenIntervals.has(roomId)) return;

    const interval = setInterval(() => {
      try {
        this.tickRegen(roomId, server);
      } catch (err) {
        console.error(`[Regen] tickRegen(${roomId}) threw:`, err);
      }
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

  private tickRegen(roomId: string, server: Server): void {
    const players = this.playersService.getAllPlayersFromRoom(roomId);
    const now = Date.now();
    this.tickPoison(roomId, players, server);
    const tick = ++this.regenTickCount;
    let healing = this.healing.get(roomId);
    if (!healing) this.healing.set(roomId, (healing = new Set()));
    const healingNow = new Set<string>();

    for (const [playerId, player] of Object.entries(players)) {
      if (player.spawnShield && !isSpawnShielded(player, now)) this.endSpawnShield(roomId, player, server);
      // Bots heal like players: same delay, rate and level scaling.
      if (player.isDead || player.away) continue;
      if (player.health >= MAX_HEALTH) continue;
      const regen = LEVEL_REGEN[this.levelOf(playerId)];
      // Higher levels also start healing sooner after a hit.
      if (now - player.lastHitAt < REGEN_IDLE_MS / regen) continue;
      healingNow.add(playerId);
      // 1.5x heals 2 and 1 on alternate ticks; 2x heals 2 every tick.
      const amount = Math.floor(REGEN_AMOUNT * regen + (tick % 2 === 0 ? 0.5 : 0));

      const newHealth = this.playersService.healIfAlive(roomId, playerId, amount, MAX_HEALTH);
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
  private tickPoison(roomId: string, players: Record<string, Player>, server: Server): void {
    for (const { victimId, poison } of this.potionsService.takeDuePoison(roomId)) {
      const player = players[victimId];
      if (!player || player.isDead || !this.playersService.getPlayerFromRoom(roomId, poison.by.id) || this.potionsService.isInvincible(victimId) || isSpawnShielded(player)) continue;
      const health = this.hurt(player, POISON_DAMAGE);
      this.manaService.noteHit(roomId, victimId);
      this.noteHit(victimId, poison.by);
      if (!player.isBot) server.to(victimId).emit('healthRegen', { id: victimId, health });
      server.to(roomId).emit('poisonTick', { id: victimId, damage: POISON_DAMAGE });
      server.to(roomId).emit('playerHealthChanged', { id: victimId, health });
      if (health <= 0) this.kill({ roomId, playerId: victimId, player, shooter: poison.by, server, style: null });
    }
  }

  /** Takes `damage` off a player's health, which restarts the wait before it regenerates. Returns what is left. */
  private hurt(player: Player, damage: number): number {
    player.health = Math.max(0, player.health - damage);
    player.lastHitAt = player.lastFoughtAt = Date.now();
    return player.health;
  }

  /** Someone spawned or came back in a new body: everyone sees they can't be hurt for now. */
  shieldSpawn(roomId: string, player: Player, server: Server): void {
    player.spawnShield = { at: player.position };
    server.to(roomId).emit('spawnShield', { id: player.playerId, up: true });
  }

  /**
   * They move by themselves, which starts the end of their spawn shield. Looking
   * around, falling and being pushed is not moving.
   */
  notePlayerMoved(player: Player, moving: boolean, now = Date.now()): void {
    const shield = player.spawnShield;
    if (!shield || shield.until !== undefined) return;
    const { x, z } = player.position;
    // Clients say so themselves, but one that doesn't can't walk about unharmed.
    if (moving || Math.hypot(x - shield.at.x, z - shield.at.z) > SPAWN_SHIELD_SLACK) shield.until = now + SPAWN_SHIELD_MS;
  }

  /** They attack: nobody can do that and be safe. */
  noteAttack(roomId: string, playerId: string, server: Server): void {
    const player = this.playersService.getPlayerFromRoom(roomId, playerId);
    if (SPAWN_SHIELD_ENDS_ON_ATTACK && player) this.endSpawnShield(roomId, player, server);
  }

  private endSpawnShield(roomId: string, player: Player, server: Server): void {
    if (!player.spawnShield) return;
    player.spawnShield = undefined;
    server.to(roomId).emit('spawnShield', { id: player.playerId, up: false });
  }

  // Told of every push given to a real player, whose client carries it out.
  private pushed: (playerId: string, impulse: Vector3) => void = () => {};
  onPush(handler: (playerId: string, impulse: Vector3) => void): void {
    this.pushed = handler;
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
  setShield(
    roomId: string,
    playerId: string,
    up: boolean,
    server: Server,
  ): void {
    const player = this.playersService.getPlayerFromRoom(roomId, playerId);
    if (!player) return;
    if (up && player.isDead) return;
    if (player.shieldUp === up) return;

    player.shieldUp = up;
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
   * - The caster's teammates are neither hurt nor pushed, nor is anyone who has just
   *   spawned (their attack ended the caster's own spawn shield).
   * - An invincible player is pushed but takes no damage and isn't poisoned.
   * - A damaging hit from someone with the poison potion poisons the target.
   * - `directTargetId` is the player the fireball itself struck; they take the
   *   direct-hit bonus.
   */
  resolveExplosion(params: {
    roomId: string;
    caster: ShooterIdentity;
    center: Vector3;
    directTargetId: string | null;
    server: Server;
    /** Everyone in the room, if the caller has just read them. */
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
  }): ExplosionResult {
    const { roomId, caster, center, directTargetId, server } = params;
    const players = params.players ?? this.playersService.getAllPlayersFromRoom(roomId);
    const result: ExplosionResult = { hits: [], knockbacks: [], blocked: [] };
    const casterLevel = this.levelOf(caster.id);
    const radiusScale = (params.radiusScale ?? LEVEL_BLAST_RADIUS[casterLevel]) * (params.reach ?? 1);
    const damageScale = params.damageScale ?? LEVEL_DAMAGE[casterLevel];

    for (const [playerId, player] of Object.entries(players)) {
      if (player.isDead || isSpawnShielded(player)) continue;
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
      else {
        server.to(id).emit('knockback', { impulse: { x: impulse.x, y: impulse.y, z: impulse.z } });
        this.pushed(id, impulse);
      }
    }

    const attacker = result.hits.length ? this.playersService.getPlayerFromRoom(roomId, caster.id) : null;
    if (attacker) attacker.lastFoughtAt = Date.now();
    for (const { id: playerId, damage } of result.hits) {
      const player = players[playerId];
      const newHealth = this.hurt(player, damage);
      this.manaService.noteHit(roomId, playerId);
      if (caster.id !== playerId) this.noteHit(playerId, caster);

      // Health is authoritative from here on: the client takes this number as is.
      server.to(playerId).emit('hit', { rayOrigin: center, health: newHealth });
      server.to(roomId).emit('playerHitReaction', { targetId: playerId });
      server.to(roomId).emit('playerHealthChanged', { id: playerId, health: newHealth });

      if (newHealth > 0 && damage > 0) this.potionsService.poisonOnHit(roomId, playerId, caster, server);

      const killed =
        newHealth <= 0 &&
        this.kill({
          roomId, playerId, player, shooter: caster, server,
          style: params.killStyle ?? (playerId === directTargetId ? 'directHit' : null),
        });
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

  /**
   * A player's health ran out. From the check that they were alive to the last
   * change there is no `await`, so two blasts can never both claim the kill.
   */
  private kill({
    roomId,
    playerId,
    player,
    shooter,
    server,
    style,
  }: {
    roomId: string;
    playerId: string;
    player: Player;
    shooter: ShooterIdentity;
    style: KillStyle | null;
    server: Server;
  }): boolean {
    if (player.isDead) return false;

    // Scoring, decided before anything changes: whether the victim was #1
    // and level 3, the kill's style, and who gets an assist.
    // Those who dropped too: a hit they landed earlier is still theirs.
    const room = this.playersService.getEveryoneInRoom(roomId);
    // Read before recordKill resets the victim's streak: it also sizes their drop.
    const victimLevel = this.levelOf(playerId);
    const bonuses = killBonuses({
      king: this.kings.get(roomId) === playerId,
      victimLevel,
      style,
    });
    const killPoints = pointsFor(bonuses);
    const hits = this.recentHits.get(playerId) ?? new Map<string, { at: number; life?: number }>();
    const assisters = assistersFor(new Map([...hits].map(([id, h]) => [id, h.at])), shooter.id, playerId, Date.now())
      .filter((id) => room[id]);
    // Points and the streak belong to the life the attack was made in. Once that
    // is over, a kill or assist only adds to the totals: a new life starts at zero.
    const stillLiving = (id: string, life?: number) =>
      !!room[id] && !room[id].isDead && (life === undefined || life === room[id].life);
    const killCounts = stillLiving(shooter.id, shooter.life);
    const scoringAssisters = assisters.filter((id) => stillLiving(id, hits.get(id)?.life));

    player.isDead = true;
    player.shieldUp = false;
    player.diedAt = Date.now();
    player.killedBy = { id: shooter.id, name: shooter.username };
    player.deaths++;
    const killer = room[shooter.id]; // missing if they left before it landed
    if (killer) killer.kills++;
    if (killer && killCounts) {
      killer.lifeKills = (killer.lifeKills ?? 0) + 1;
      killer.score = (killer.score ?? 0) + killPoints;
    }
    for (const id of assisters) room[id].assists = (room[id].assists ?? 0) + 1;
    for (const id of scoringAssisters) room[id].score = (room[id].score ?? 0) + POINTS.assist;

    // The victim's life is over: saved, then forgotten.
    const score = player.score ?? 0;
    player.bestLife = Math.max(player.bestLife ?? 0, score);
    player.lastLife = { score, best: player.bestLife };
    if (!player.isBot) this.lifeEnded(roomId, player, shooter);
    player.score = 0;
    player.lifeKills = 0;

    // Deliberately NOT removing the victim from the spatial grid here: grid
    // membership only drives playerMoved broadcast fan-out (see
    // MovementService.move), not hit detection, and removing them stops the
    // killer's movement updates from reaching the corpse — freezing KillCam on
    // the client mid-chase. Leaving their stale grid entry in place keeps them
    // receiving nearby updates until they move again post-respawn, at which
    // point updatePlayerCell relocates/refreshes it naturally.

    server.to(playerId).emit('youDied', player.lastLife);
    this.recentHits.delete(playerId);
    server.to(roomId).emit('playerDead', {
      killerId: shooter.id,
      victimId: playerId,
      killerName: shooter.username,
      victimName: player.username,
      killerScore: killer?.score ?? 0,
      bonuses,
      assisters: assisters.map((id) => ({
        id,
        name: room[id].username,
        score: room[id].score,
        assists: room[id].assists,
      })),
    });
    if (killCounts && !shooter.isBot) {
      const reasons: ScoreReason[] = ['kill', ...bonuses];
      server.to(shooter.id).emit('scored', { reasons, points: killPoints });
    }
    for (const id of scoringAssisters) {
      if (!room[id].isBot) server.to(id).emit('scored', { reasons: ['assist'], points: POINTS.assist });
    }

    this.updateTeamScores(roomId, server);
    this.recordKill(roomId, shooter, killCounts, playerId, player.username, server);
    this.potionsService.onDeath(roomId, playerId, victimLevel, player.position, server);
    this.updateKing(roomId, server);
    this.scheduleRespawn(roomId, playerId, player, server);
    return true;
  }

  /** Until a dead player is due back. */
  respawnsInMs(player: Player): number {
    return Math.max(0, (player.diedAt ?? 0) + RESPAWN_DELAY_MS - Date.now());
  }

  /**
   * Brings a dead player back RESPAWN_DELAY_MS after their death. If they are
   * away by then nothing happens: call it again when they return.
   */
  scheduleRespawn(roomId: string, playerId: string, player: Player, server: Server): void {
    const { life } = player;
    setTimeout(() => {
      try {
        // Skip if they left, are back already, or the room is gone (and its number reused).
        if (!player.isDead || player.life !== life || player.away) return;
        if (this.playersService.getPlayerFromRoom(roomId, playerId) !== player) return;

        // The player's own client stands them there too ('playerRespawned').
        const newPos = player.isBot && !player.team
          ? this.physicsService.getSpawnPosition(roomId)
          : this.physicsService.getRespawnPosition(roomId, playerId, player.team);

        player.life++;
        player.lifeStartedAt = Date.now();
        player.isDead = false;
        player.health = MAX_HEALTH;
        player.position = newPos;
        player.lastHitAt = Date.now();

        this.manaService.reset(roomId, playerId, server);
        server.to(playerId).emit('spawnPoint', newPos);
        server.to(roomId).emit('playerRespawned', {
          id: playerId,
          position: newPos,
          health: MAX_HEALTH,
        });
        this.shieldSpawn(roomId, player, server);
      } catch (err) {
        console.error(`[Combat] Respawn failed for ${playerId}:`, err);
      }
    }, this.respawnsInMs(player));
  }
}
