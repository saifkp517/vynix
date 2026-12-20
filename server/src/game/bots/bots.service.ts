import { PotionsService } from '../combat/potions.service';
import { TrapsService } from '../combat/traps.service';
import type { PotionType } from '../../../../shared/potions';

// Bots go for a flask within this distance while roaming, and for a healing
// draught within the larger one while fleeing.
const BOT_POTION_SEEK_RADIUS = 20;
const BOT_POTION_FLEE_RADIUS = 70;
// A bot below BOT_LOW_MANA looks for a mana flask this far while roaming, and
// this far even in the middle of a duel (it can't cast anyway).
const BOT_LOW_MANA = 20;
const BOT_MANA_SEEK_RADIUS = 50;
const BOT_MANA_FIGHT_RADIUS = 30;

// ── Shield ──
// An enemy this close whose crosshair is within BOT_SHIELD_FACING_DOT of the
// bot (cosine of the angle) counts as a threat the bot may raise its shield for.
const BOT_SHIELD_THREAT_RADIUS = 60;
const BOT_SHIELD_CLOSE_RADIUS = 35;
const BOT_SHIELD_FACING_DOT = 0.9;
// Chance per bot tick (BOT_TICK_MS) of raising it, by situation. Out of mana
// is certain: blocking is the only way to earn it back.
const BOT_SHIELD_CHANCE_CLOSE = 0.15;
const BOT_SHIELD_CHANCE_FAR = 0.05;
const BOT_SHIELD_CHANCE_RECOVERING = 0.5;
// Out of mana = can't afford this many fireballs.
const BOT_SHIELD_LOW_MANA_SHOTS = 2;
// Held for a random time in this range (longer when out of mana), never
// dropped before the minimum except by a stun, and not re-raised for a cooldown.
const BOT_SHIELD_HOLD_MIN_MS = 500;
const BOT_SHIELD_HOLD_MAX_MS = 2000;
const BOT_SHIELD_HOLD_LOW_MANA_MIN_MS = 1500;
const BOT_SHIELD_HOLD_LOW_MANA_MAX_MS = 3000;
const BOT_SHIELD_COOLDOWN_MIN_MS = 1500;
const BOT_SHIELD_COOLDOWN_MAX_MS = 4000;
const BOT_SHIELD_COOLDOWN_LOW_MANA_MS = 500;

// ── Stun traps ──
// At most one drop per bot every MIN..MAX ms (a player only keeps one trap at
// a time, so more would just replace it). Dropped while fleeing from a chaser
// within BOT_TRAP_CHASER_RADIUS, or occasionally on patrol close to a flask.
const BOT_TRAP_INTERVAL_MIN_MS = 15_000;
const BOT_TRAP_INTERVAL_MAX_MS = 25_000;
const BOT_TRAP_FIRST_MIN_MS = 8_000;
const BOT_TRAP_FIRST_MAX_MS = 20_000;
const BOT_TRAP_CHASER_RADIUS = 45;
const BOT_TRAP_PATROL_FLASK_RADIUS = 14;
const BOT_TRAP_PATROL_CHANCE = 0.1;
// Patrol traps keep enough mana back for a few fireballs.
const BOT_TRAP_PATROL_MANA_RESERVE = 25;
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Vector3 } from 'three';
import { Server } from 'socket.io';
import { v4 as uuidv4 } from 'uuid';

import { PlayersService } from '../players/players.service';
import { MovementService } from '../movement/movement.service';
import { PhysicsService } from '../physics/physics.service';
import { CombatService } from '../combat/combat.service';
import { FireballService } from '../combat/fireball.service';
import { ManaService } from '../combat/mana.service';
import { TerrainService } from '../terrain/terrain.service';
import { RoomsService } from '../rooms/rooms.service';
import { FIREBALL_MANA_COST, TRAP_MANA_COST } from '../../../../shared/mana';
import { climbStep } from '../../../../shared/terrain';
import { FIREBALL_COOLDOWN_MS, FIREBALL_SPEED, fireballLaunchDirection } from '../../../../shared/fireball';
import { type Player, PLAYER_HEIGHT, PLAYER_HITBOX_Y_OFFSET, PLAYER_RADIUS } from '../players/players.types';
import {
  BOT_ID_PREFIX,
  BOT_TICK_MS,
  BOT_CLUSTER_CELL_SIZE,
  BOT_JOIN_DELAY_MIN_MS,
  BOT_JOIN_DELAY_MAX_MS,
  BOT_THINK_INTERVAL_MIN_MS,
  BOT_THINK_INTERVAL_MAX_MS,
  BOT_MOVE_SPEED_MIN,
  BOT_MOVE_SPEED_MAX,
  BOT_ENGAGEMENT_RADIUS_MIN,
  BOT_ENGAGEMENT_RADIUS_MAX,
  BOT_HOLD_DISTANCE_MIN,
  BOT_HOLD_DISTANCE_MAX,
  BOT_REACTION_DELAY_MIN_MS,
  BOT_REACTION_DELAY_MAX_MS,
  BOT_FIREBALL_COOLDOWN_EXTRA_MAX_MS,
  BOT_KNOCKBACK_DECAY,
  BOT_AIM_LEAD_WINDOW_MS,
  BOT_AIM_ERROR_MAX_RAD,
  BOT_ROAM_OFFSET_RADIUS,
  BOT_MAX_ENGAGERS_PER_TARGET,
  BOT_LOW_HEALTH_THRESHOLD_MIN,
  BOT_LOW_HEALTH_THRESHOLD_MAX,
  BOT_LOW_HEALTH_THRESHOLD_ABS_MAX,
  BOT_FLEE_SAFE_DISTANCE,
  BOT_HEAL_AMOUNT_PER_TICK,
  BOT_HEAL_START_DELAY_MS,
  BOT_VENGEANCE_RATE,
} from './bots.constants';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const randomJoinDelay = () =>
  BOT_JOIN_DELAY_MIN_MS +
  Math.random() * (BOT_JOIN_DELAY_MAX_MS - BOT_JOIN_DELAY_MIN_MS);
const randomBetween = (min: number, max: number) => min + Math.random() * (max - min);
const randomThinkInterval = () =>
  randomBetween(BOT_THINK_INTERVAL_MIN_MS, BOT_THINK_INTERVAL_MAX_MS);

// A bot's behavioral state. Movement and state transitions run on every
// room tick regardless of state (so bots are always visibly moving); only
// fresh target *acquisition* while ROAMING is gated by the slower per-bot
// think cadence — see tickBot.
type BotFsmState = 'ROAMING' | 'HUNTING' | 'ENGAGED' | 'FLEEING' | 'HEALING';

// Per-bot personality/reaction traits, seeded once at spawn (scaled by
// BOT_VENGEANCE_RATE), plus the mutable bookkeeping needed to keep each bot
// deciding on its own independent clock instead of in lockstep with every
// other bot in the room.
interface BotState {
  fsmState: BotFsmState;
  moveSpeed: number;
  engagementRadius: number;
  holdDistance: number;
  reactionDelayMs: number;
  fireCooldownMs: number;
  lowHealthThreshold: number;
  aimErrorMaxRad: number;
  roamOffset: Vector3;
  nextThinkAt: number;
  lastFiredAt: number;
  targetAcquiredAt: number;
  velocity: Vector3;
  // Horizontal speed (units per second) left over from fireball knockback;
  // decays every tick, see applyKnockback.
  knockback: Vector3;
  // Direction a FLEEING bot runs along — captured once when the flee
  // triggers so it's a straight line out, not re-aimed every tick as the
  // cluster centroid drifts.
  fleeDirection: Vector3 | null;
  // Set when a cliff stops the bot: a different heading to follow until
  // detourUntil, after which it goes back to heading for its goal.
  detourDir: Vector3 | null;
  detourUntil: number;
  // Shield bookkeeping (the shield itself lives on the Player record): until
  // when to hold the current raise, the earliest it may drop, and when it may
  // next go up.
  shieldUntil: number;
  shieldMinUntil: number;
  nextShieldAt: number;
  // Earliest the bot may drop its next stun trap.
  nextTrapAt: number;
}

/**
 * Bots are ordinary Player records (isBot: true, no socket) that a per-room
 * interval drives through the same MovementService/CombatService paths a
 * real client uses, so they're bound by identical physics and combat rules.
 * They never hold a socket, so state broadcasts only ever reach real clients
 * near them — bandwidth still scales with real player count, not bot count.
 */
@Injectable()
export class BotsService implements OnModuleDestroy {
  private readonly roomIntervals = new Map<string, NodeJS.Timeout>();
  // Sticky target lock per bot — kept until the target dies, leaves engagement
  // range, or terrain breaks line of sight, instead of re-picking nearest every tick.
  private readonly botTargets = new Map<string, string>();
  // Per-bot traits + independent think-timer state — see BotState.
  private readonly botStates = new Map<string, BotState>();

  constructor(
    private readonly playersService: PlayersService,
    private readonly movementService: MovementService,
    private readonly physicsService: PhysicsService,
    private readonly combatService: CombatService,
    private readonly fireballService: FireballService,
    private readonly terrainService: TerrainService,
    private readonly potionsService: PotionsService,
    private readonly roomsService: RoomsService,
    private readonly manaService: ManaService,
    private readonly trapsService: TrapsService,
  ) {}

  /**
   * Trickles bots into the room one at a time on a random delay so it reads
   * as real players joining rather than a room instantly filling up. Does
   * not await the trickle itself — callers get control back immediately.
   */
  async fillRoom(roomId: string, targetCount: number, server: Server): Promise<void> {
    const players = await this.playersService.getAllPlayersFromRoom(roomId);
    const botsNeeded = targetCount - Object.keys(players).length;

    if (botsNeeded <= 0) return;

    this.startTicking(roomId, server);
    void this.trickleBots(roomId, botsNeeded, server);
  }

  private async trickleBots(roomId: string, count: number, server: Server): Promise<void> {
    for (let i = 0; i < count; i++) {
      await delay(randomJoinDelay());
      // Room may have ended (game-over cleanup / stopRoom) while we were
      // waiting — stop trickling instead of spawning bots into a dead room.
      if (!this.roomIntervals.has(roomId)) return;
      await this.spawnBot(roomId, server);
    }
  }

  stopRoom(roomId: string): void {
    const interval = this.roomIntervals.get(roomId);
    if (interval) {
      clearInterval(interval);
      this.roomIntervals.delete(roomId);
    }
  }

  /**
   * Stops ticking a room and forgets its bots' in-memory state (target locks,
   * traits). Called when a room has no real players left — no point paying
   * CPU/network for bots fighting each other with nobody watching. Redis
   * cleanup for the bot Player records happens via RoomsService.removeRoom,
   * called by the caller alongside this.
   */
  async destroyRoom(roomId: string): Promise<void> {
    const players = await this.playersService.getAllPlayersFromRoom(roomId);
    for (const [id, player] of Object.entries(players)) {
      if (player.isBot) {
        this.botStates.delete(id);
        this.botTargets.delete(id);
        this.manaService.forgetPlayer(id);
      }
    }
    this.stopRoom(roomId);
  }

  private async spawnBot(roomId: string, server: Server): Promise<void> {
    const botId = `${BOT_ID_PREFIX}${uuidv4()}`;
    let spawnPoint = await this.physicsService.getSpawnPosition(roomId);
    spawnPoint.y = this.terrainService.getHeight(spawnPoint.x, spawnPoint.z) + PLAYER_HEIGHT;
    spawnPoint = this.physicsService.resolveGroundObstacles(spawnPoint, PLAYER_RADIUS);

    const bot: Player = {
      socketId: botId,
      room: roomId,
      username: `${BOT_ID_PREFIX}${botId.slice(BOT_ID_PREFIX.length, BOT_ID_PREFIX.length + 6)}`,
      position: spawnPoint,
      velocity: new Vector3(0, 0, 0),
      health: 100,
      isDead: false,
      kills: 0,
      deaths: 0,
      cameraDirection: new Vector3(0, 0, -1),
      isBot: true,
      lastHitAt: Date.now(), // unused — bots heal via their own FLEEING/HEALING states, not the regen loop
      shieldUp: false,
    };

    await this.playersService.setPlayerInRoom(bot);
    this.physicsService.updatePlayerCell(roomId, botId, spawnPoint);

    this.botStates.set(botId, {
      fsmState: 'ROAMING',
      moveSpeed: randomBetween(BOT_MOVE_SPEED_MIN, BOT_MOVE_SPEED_MAX),
      // Not scaled by BOT_VENGEANCE_RATE — see constants file. Detection
      // range is what keeps fights 1-on-1 regardless of aggression level.
      engagementRadius: randomBetween(BOT_ENGAGEMENT_RADIUS_MIN, BOT_ENGAGEMENT_RADIUS_MAX),
      holdDistance: randomBetween(BOT_HOLD_DISTANCE_MIN, BOT_HOLD_DISTANCE_MAX),
      reactionDelayMs: randomBetween(BOT_REACTION_DELAY_MIN_MS, BOT_REACTION_DELAY_MAX_MS),
      // The server enforces FIREBALL_COOLDOWN_MS for everyone; bots add a
      // per-bot extra so they do not all cast on the same beat.
      fireCooldownMs:
        FIREBALL_COOLDOWN_MS + randomBetween(0, BOT_FIREBALL_COOLDOWN_EXTRA_MAX_MS) / BOT_VENGEANCE_RATE,
      lowHealthThreshold: Math.min(
        randomBetween(BOT_LOW_HEALTH_THRESHOLD_MIN, BOT_LOW_HEALTH_THRESHOLD_MAX) /
          BOT_VENGEANCE_RATE,
        BOT_LOW_HEALTH_THRESHOLD_ABS_MAX,
      ),
      // Higher vengeance = tighter aim cone (more accurate); lower = wider
      // spread. Clamped so a very low vengeance rate can't make bots
      // literally unable to hit anything.
      aimErrorMaxRad: Math.min(
        BOT_AIM_ERROR_MAX_RAD / BOT_VENGEANCE_RATE,
        BOT_AIM_ERROR_MAX_RAD * 4,
      ),
      roamOffset: new Vector3(
        randomBetween(-BOT_ROAM_OFFSET_RADIUS, BOT_ROAM_OFFSET_RADIUS),
        0,
        randomBetween(-BOT_ROAM_OFFSET_RADIUS, BOT_ROAM_OFFSET_RADIUS),
      ),
      // Staggered first think so freshly spawned bots don't all sync up
      // with each other or with bots that joined earlier.
      nextThinkAt: Date.now() + Math.random() * randomThinkInterval(),
      lastFiredAt: 0,
      targetAcquiredAt: 0,
      velocity: new Vector3(0, 0, 0),
      knockback: new Vector3(0, 0, 0),
      fleeDirection: null,
      detourDir: null,
      detourUntil: 0,
      shieldUntil: 0,
      shieldMinUntil: 0,
      nextShieldAt: 0,
      nextTrapAt: Date.now() + randomBetween(BOT_TRAP_FIRST_MIN_MS, BOT_TRAP_FIRST_MAX_MS),
    });

    server.to(roomId).emit('playerJoined', {
      id: botId,
      username: bot.username,
      position: spawnPoint,
      velocity: bot.velocity,
      health: bot.health,
      kills: 0,
      deaths: 0,
      isDead: false,
    });
  }

  private startTicking(roomId: string, server: Server): void {
    if (this.roomIntervals.has(roomId)) return;

    const interval = setInterval(() => {
      void this.tickRoom(roomId, server);
    }, BOT_TICK_MS);

    this.roomIntervals.set(roomId, interval);
  }

  private async tickRoom(roomId: string, server: Server): Promise<void> {
    const players = await this.playersService.getAllPlayersFromRoom(roomId);
    const entities = Object.entries(players);

    if (entities.length === 0) {
      this.stopRoom(roomId);
      return;
    }

    // Self-healing backstop: if a room somehow still has bots but no real
    // players (a missed disconnect event, a restart, a dev reload that never
    // fired handleDisconnect), the tick loop itself notices and tears the
    // room down instead of quietly grinding bot-vs-bot forever. This is the
    // same reap GameGateway.reapIfNoRealPlayersLeft does on disconnect — this
    // just covers every path that check can't see.
    const hasRealPlayer = entities.some(([, p]) => !p.isBot);
    if (!hasRealPlayer) {
      await this.destroyRoom(roomId);
      await this.roomsService.removeRoom(roomId);
      return;
    }

    const bots = entities.filter(([, p]) => p.isBot && !p.isDead);
    if (bots.length === 0) return;

    // Cluster and engagement targets are treated identically for players and
    // bots per-tick, so bots can end up chasing or shooting other bots.
    const cluster = this.computeClusterCentroid(entities.map(([, p]) => p));

    for (const [botId, bot] of bots) {
      await this.tickBot(roomId, botId, bot, entities, cluster, server);
    }
  }

  private computeClusterCentroid(entities: Player[]): Vector3 {
    const buckets = new Map<string, Vector3[]>();

    for (const entity of entities) {
      const key = `${Math.floor(entity.position.x / BOT_CLUSTER_CELL_SIZE)}_${Math.floor(entity.position.z / BOT_CLUSTER_CELL_SIZE)}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key)!.push(entity.position);
    }

    let densest = entities.map((entity) => entity.position);
    for (const positions of buckets.values()) {
      if (positions.length > densest.length) densest = positions;
    }

    const sum = densest.reduce((acc, position) => acc.add(position.clone()), new Vector3());
    return sum.divideScalar(densest.length);
  }

  private async tickBot(
    roomId: string,
    botId: string,
    bot: Player,
    entities: [string, Player][],
    cluster: Vector3,
    server: Server,
  ): Promise<void> {
    const state = this.botStates.get(botId);
    if (!state) return; // spawned before this tick's state map was populated

    const now = Date.now();

    // A fireball blast pushes a bot before it decides anything else this tick.
    bot = await this.applyKnockback(roomId, botId, bot, state, server);
    // Stunned by a trap: frozen, no casting. The server already dropped the
    // shield (and refuses to raise it while stunned); just forget the hold.
    if (this.combatService.isStunned(botId)) {
      state.shieldUntil = 0;
      return;
    }

    // Health check runs every tick, independent of think cadence, so a bot
    // never keeps fighting a tick past its threshold just because it wasn't
    // its turn to "think" — the instant it's low, it breaks off.
    if (
      state.fsmState !== 'FLEEING' &&
      state.fsmState !== 'HEALING' &&
      bot.health > 0 &&
      bot.health <= state.lowHealthThreshold
    ) {
      state.fsmState = 'FLEEING';
      state.fleeDirection = this.computeFleeDirection(bot.position, cluster);
      this.botTargets.delete(botId);
    }

    if (state.fsmState === 'FLEEING' || state.fsmState === 'HEALING') {
      await this.tickRecovery(roomId, botId, bot, state, cluster, entities, server);
      return;
    }

    // ---- ROAMING / HUNTING / ENGAGED ----

    const isEngageable = (id: string, entity: Player): number | null => {
      if (id === botId || entity.isDead) return null;

      const distance = bot.position.distanceTo(entity.position);
      if (distance > state.engagementRadius) return null;

      const aimPoint = entity.position.clone().setY(entity.position.y - PLAYER_HITBOX_Y_OFFSET);
      const direction = aimPoint.clone().sub(bot.position).normalize();
      if (this.physicsService.isPathOccluded(bot.position, direction, distance)) {
        return null; // in range but a cliff, hill, or trunk blocks line of sight
      }

      return distance;
    };

    // How many other bots are currently locked onto a given target — caps
    // pile-ons so no single entity (bot or real player) ever faces more than
    // BOT_MAX_ENGAGERS_PER_TARGET bots at once. Type-agnostic: bots and real
    // players are treated identically for targeting, no species preference.
    const engagerCounts = new Map<string, number>();
    for (const [otherBotId, targetId] of this.botTargets) {
      if (otherBotId === botId) continue;
      engagerCounts.set(targetId, (engagerCounts.get(targetId) ?? 0) + 1);
    }

    const entityMap = new Map(entities);
    const lockedId = this.botTargets.get(botId);
    let nearestTarget: { id: string; player: Player; distance: number } | null = null;

    if (lockedId) {
      const lockedEntity = entityMap.get(lockedId);
      const distance = lockedEntity ? isEngageable(lockedId, lockedEntity) : null;
      // Drop the lock only if the target died or left engagement range/LOS.
      // Otherwise the lock holds even if a *closer* target shows up — a bot
      // never abandons a fight mid-engagement just because someone nearer
      // walked by, regardless of whether either one is a bot or a player.
      if (lockedEntity && distance !== null) {
        nearestTarget = { id: lockedId, player: lockedEntity, distance };
      } else {
        this.botTargets.delete(botId);
      }
    }

    // Only scan for a *fresh* target while idle, and only on this bot's own
    // jittered cadence — this is the one thing still gated by think timing,
    // so a room full of bots doesn't all snap onto a newly-visible player on
    // the same tick. Movement below always runs regardless.
    if (!nearestTarget && now >= state.nextThinkAt) {
      state.nextThinkAt = now + randomThinkInterval();

      // Nearest engageable entity wins, bot or real player alike — no
      // species preference. Skip anyone already swarmed by enough other
      // bots so pile-ons stay capped regardless of target type.
      for (const [id, entity] of entities) {
        const distance = isEngageable(id, entity);
        if (distance === null) continue;
        if ((engagerCounts.get(id) ?? 0) >= BOT_MAX_ENGAGERS_PER_TARGET) continue;

        if (!nearestTarget || distance < nearestTarget.distance) {
          nearestTarget = { id, player: entity, distance };
        }
      }

      if (nearestTarget) {
        this.botTargets.set(botId, nearestTarget.id);
        state.targetAcquiredAt = now;
      }
    }

    let newPosition = bot.position.clone();
    let velocity = new Vector3(0, 0, 0);
    const lowMana = !this.manaService.canSpend(botId, BOT_LOW_MANA, now);

    if (nearestTarget) {
      // Locked on someone — chase them if they drift back out past hold
      // distance, otherwise hold and just shoot. Never gives up until dead,
      // out of range, or terrain breaks line of sight (handled above).
      state.fsmState = nearestTarget.distance > state.holdDistance ? 'HUNTING' : 'ENGAGED';

      // Out of mana and a mana flask close by: go for it (it can't cast anyway).
      const manaFlask = lowMana
        ? this.potionsService.nearestSpot(roomId, bot.position.x, bot.position.z, ['mana'], BOT_MANA_FIGHT_RADIUS)
        : null;

      if (manaFlask) {
        const toFlask = new Vector3(manaFlask.x - bot.position.x, 0, manaFlask.z - bot.position.z);
        if (toFlask.length() > 1) {
          newPosition = this.moveOnTerrain(bot, state, toFlask.normalize(), state.moveSpeed, now);
          velocity = newPosition.clone().sub(bot.position).setY(0);
        }
      } else if (nearestTarget.distance > state.holdDistance) {
        const toTarget = nearestTarget.player.position.clone().sub(bot.position);
        toTarget.y = 0;
        if (toTarget.length() > 0.1) {
          const direction = toTarget.normalize();
          newPosition = this.moveOnTerrain(bot, state, direction, state.moveSpeed, now);
          velocity = newPosition.clone().sub(bot.position).setY(0);
        }
      }
    } else {
      state.fsmState = 'ROAMING';
      // Roam toward the cluster centroid plus this bot's own persistent
      // offset, so idle bots spread out instead of stacking on one point.
      // Runs every tick (not gated by think cadence) so idle bots are
      // always visibly drifting instead of freezing between long pauses.
      // Detour for a flask if one is close by (heal only when hurt).
      const wanted: PotionType[] = bot.health < 80 ? ['heal', 'mana'] : ['mana'];
      // Out of mana: the mana flask is worth a longer walk than anything else.
      const flask =
        (lowMana
          ? this.potionsService.nearestSpot(roomId, bot.position.x, bot.position.z, ['mana'], BOT_MANA_SEEK_RADIUS)
          : null) ??
        this.potionsService.nearestSpot(roomId, bot.position.x, bot.position.z, wanted, BOT_POTION_SEEK_RADIUS);
      const roamTarget = flask ? new Vector3(flask.x, bot.position.y, flask.z) : cluster.clone().add(state.roamOffset);
      const toRoamTarget = roamTarget.sub(bot.position);
      if (toRoamTarget.length() > 1) {
        const direction = toRoamTarget.normalize();
        newPosition = this.moveOnTerrain(bot, state, direction, state.moveSpeed, now);
        velocity = newPosition.clone().sub(bot.position).setY(0);
      }
    }

    newPosition = this.physicsService.resolveGroundObstacles(newPosition, PLAYER_RADIUS);
    newPosition.y = this.terrainService.getHeight(newPosition.x, newPosition.z) + PLAYER_HEIGHT;
    state.velocity = velocity;

    let cameraDirection = nearestTarget
      ? nearestTarget.player.position
          .clone()
          .setY(nearestTarget.player.position.y - PLAYER_HITBOX_Y_OFFSET)
          .sub(newPosition)
          .normalize()
      : bot.cameraDirection;

    if (nearestTarget) {
      cameraDirection = this.applyAimError(cameraDirection, state.aimErrorMaxRad);
    }

    // Shield: raised against someone aiming at the bot, facing them while it is
    // up. A bot that is ready to cast drops it first (after the minimum hold).
    const readyToFire =
      !!nearestTarget &&
      now - state.targetAcquiredAt >= state.reactionDelayMs &&
      now - state.lastFiredAt >= state.fireCooldownMs &&
      this.manaService.canSpend(botId, FIREBALL_MANA_COST, now);
    const shieldFacing = await this.updateShield(
      roomId,
      botId,
      bot,
      newPosition,
      state,
      entities,
      now,
      readyToFire,
      BOT_SHIELD_CHANCE_CLOSE,
      server,
    );
    if (shieldFacing) cameraDirection = shieldFacing;

    const { nearbySocketIds } = await this.movementService.process(
      botId,
      roomId,
      newPosition,
      velocity,
      cameraDirection,
    );

    for (const id of nearbySocketIds) {
      server.to(id).emit('playerMoved', {
        id: botId,
        username: bot.username,
        position: newPosition,
        velocity,
        cameraDirection,
      });
    }

    if (!nearestTarget) {
      // Idle on patrol: now and then leave a trap near a flask others will come for.
      await this.maybeDropTrap(roomId, botId, newPosition, state, entities, now, 'patrol', server);
      return;
    }

    // Shielded bots can't cast (FireballService refuses): hold fire.
    if (shieldFacing) return;

    // Human-like reaction time before the first shot of an engagement, then
    // a tight per-bot cooldown between subsequent shots — every tick once
    // engaged, not paced to the (much slower) think cadence, so a locked-on
    // bot reads as relentless rather than taking occasional potshots.
    if (now - state.targetAcquiredAt < state.reactionDelayMs) return;
    if (now - state.lastFiredAt < state.fireCooldownMs) return;
    // Out of mana: hold fire (no cast attempt, no cooldown spent) until there is enough.
    if (!this.manaService.canSpend(botId, FIREBALL_MANA_COST, now)) return;
    state.lastFiredAt = now;

    await this.castAt(roomId, botId, bot, newPosition, nearestTarget.id, nearestTarget.player, server);
  }

  /**
   * Casts a fireball at where `target` will be when it arrives: the target's
   * velocity (estimated from its position history) times the flight time, solved
   * with a couple of fixed-point passes, then lifted for the fireball's drop.
   * The per-bot aim error cone still applies.
   */
  private async castAt(
    roomId: string,
    botId: string,
    bot: Player,
    from: Vector3,
    targetId: string,
    target: Player,
    server: Server,
  ): Promise<void> {
    const center = target.position.clone().setY(target.position.y - PLAYER_HITBOX_Y_OFFSET);
    const velocity = this.physicsService.getVelocityEstimate(targetId, BOT_AIM_LEAD_WINDOW_MS) ?? new Vector3();
    velocity.y = 0; // jumps are not predictable from position samples

    const aim = center.clone();
    for (let i = 0; i < 2; i++) {
      // Flight time to the current aim point (the drop is small next to the lead).
      const flight = from.distanceTo(aim) / FIREBALL_SPEED;
      aim.copy(center).addScaledVector(velocity, flight);
    }

    const launch = { x: 0, y: 0, z: 0 };
    fireballLaunchDirection(from, aim, launch);
    const direction = this.applyAimError(new Vector3(launch.x, launch.y, launch.z), this.botStates.get(botId)!.aimErrorMaxRad);

    await this.fireballService.castFireball(
      { id: botId, username: bot.username, isBot: true },
      {
        roomId,
        origin: { x: from.x, y: from.y, z: from.z },
        direction: { x: direction.x, y: direction.y, z: direction.z },
      },
      server,
    );
  }

  // Runs the FLEEING and HEALING states: sprint straight out along the
  // captured flee direction until clear of the fight, then sit and heal to
  // full before tickBot lets the bot resume hunting on the next tick.
  private async tickRecovery(
    roomId: string,
    botId: string,
    bot: Player,
    state: BotState,
    cluster: Vector3,
    entities: [string, Player][],
    server: Server,
  ): Promise<void> {
    if (state.fsmState === 'FLEEING') {
      // A healing draught nearby beats running away.
      const heal = this.potionsService.nearestSpot(roomId, bot.position.x, bot.position.z, ['heal'], BOT_POTION_FLEE_RADIUS);
      const direction = heal
        ? new Vector3(heal.x - bot.position.x, 0, heal.z - bot.position.z).normalize()
        : state.fleeDirection ?? this.computeFleeDirection(bot.position, cluster);
      let newPosition = this.moveOnTerrain(bot, state, direction, state.moveSpeed, Date.now());
      const velocity = newPosition.clone().sub(bot.position).setY(0);
      // A cliff turned the runner aside: keep that heading for the rest of the flight.
      if (state.detourDir && Date.now() < state.detourUntil) state.fleeDirection = state.detourDir.clone();
      newPosition = this.physicsService.resolveGroundObstacles(newPosition, PLAYER_RADIUS);
      newPosition.y = this.terrainService.getHeight(newPosition.x, newPosition.z) + PLAYER_HEIGHT;
      state.velocity = velocity;

      // Run with the shield up and facing the chaser when one is on the bot's tail.
      const now = Date.now();
      const shieldFacing = await this.updateShield(
        roomId,
        botId,
        bot,
        newPosition,
        state,
        entities,
        now,
        false,
        BOT_SHIELD_CHANCE_RECOVERING,
        server,
      );
      const cameraDirection = shieldFacing ?? bot.cameraDirection;

      const { nearbySocketIds } = await this.movementService.process(
        botId,
        roomId,
        newPosition,
        velocity,
        cameraDirection,
      );

      for (const id of nearbySocketIds) {
        server.to(id).emit('playerMoved', {
          id: botId,
          username: bot.username,
          position: newPosition,
          velocity,
          cameraDirection,
        });
      }

      // Leave a trap behind for whoever is chasing.
      await this.maybeDropTrap(roomId, botId, newPosition, state, entities, now, 'flee', server);

      const nearestDistance = entities.reduce((min, [id, entity]) => {
        if (id === botId || entity.isDead) return min;
        return Math.min(min, newPosition.distanceTo(entity.position));
      }, Infinity);

      if (nearestDistance >= BOT_FLEE_SAFE_DISTANCE) {
        state.fsmState = 'HEALING';
      }
      return;
    }

    // HEALING — hold position and climb back to full health before
    // resuming the hunt. No socket to target (bots don't get healthRegen
    // emits), so this just writes the new health straight to Redis. Health
    // only starts climbing once the bot hasn't been shot for
    // BOT_HEAL_START_DELAY_MS — stands in for the invincibility bots no
    // longer get, so staying on a fleeing bot's tail still denies its heal.
    // Someone still coming for the resting bot: shield up, facing them.
    const restFacing = await this.updateShield(
      roomId,
      botId,
      bot,
      bot.position,
      state,
      entities,
      Date.now(),
      false,
      BOT_SHIELD_CHANCE_RECOVERING,
      server,
    );
    if (restFacing) {
      const still = new Vector3(0, 0, 0);
      const { nearbySocketIds } = await this.movementService.process(botId, roomId, bot.position, still, restFacing);
      for (const id of nearbySocketIds) {
        server.to(id).emit('playerMoved', {
          id: botId,
          username: bot.username,
          position: bot.position,
          velocity: still,
          cameraDirection: restFacing,
        });
      }
    }

    if (Date.now() - bot.lastHitAt < BOT_HEAL_START_DELAY_MS) {
      return;
    }

    if (bot.health < 100) {
      const newHealth = Math.min(100, bot.health + BOT_HEAL_AMOUNT_PER_TICK);
      await this.playersService.updatePlayerInRoom(roomId, botId, { health: newHealth });
    }

    if (bot.health >= 100) {
      state.fsmState = 'ROAMING';
      state.fleeDirection = null;
    }
  }

  // ── Shield ───────────────────────────────────────────────────────────────────

  /**
   * The nearest living enemy whose crosshair is on `from` (within
   * BOT_SHIELD_FACING_DOT) with a clear line of sight, or null. Players and
   * bots alike: the shield reacts to being aimed at, not to who is aiming.
   */
  private findShieldThreat(botId: string, from: Vector3, entities: [string, Player][]): Player | null {
    let best: Player | null = null;
    let bestDistance = BOT_SHIELD_THREAT_RADIUS;
    for (const [id, entity] of entities) {
      if (id === botId || entity.isDead) continue;
      const distance = from.distanceTo(entity.position);
      if (distance >= bestDistance) continue;
      const look = entity.cameraDirection;
      if (!look || look.lengthSq() < 1e-6) continue;
      const toBot = from.clone().sub(entity.position).normalize();
      if (look.clone().normalize().dot(toBot) < BOT_SHIELD_FACING_DOT) continue;
      const aimPoint = from.clone().setY(from.y - PLAYER_HITBOX_Y_OFFSET);
      const direction = aimPoint.clone().sub(entity.position).normalize();
      if (this.physicsService.isPathOccluded(entity.position, direction, distance)) continue;
      best = entity;
      bestDistance = distance;
    }
    return best;
  }

  /**
   * Raises or lowers the bot's shield for this tick. Raised (at random, so bots
   * don't all react on the same beat) when an enemy is aiming at it, always when
   * it is too low on mana to cast (blocking earns mana). Held 0.5-2s (1.5-3s
   * when out of mana), never flickered: a cooldown follows every drop. Dropped
   * early, after the minimum hold, when the threat is gone or when the bot is
   * ready to cast (shielded players can't).
   *
   * Returns the direction to face while the shield is up (the blocking arc is
   * centred on the player's cameraDirection), or null when it is down.
   */
  private async updateShield(
    roomId: string,
    botId: string,
    bot: Player,
    position: Vector3,
    state: BotState,
    entities: [string, Player][],
    now: number,
    readyToFire: boolean,
    chanceClose: number,
    server: Server,
  ): Promise<Vector3 | null> {
    const threat = this.findShieldThreat(botId, position, entities);
    const lowMana = !this.manaService.canSpend(botId, FIREBALL_MANA_COST * BOT_SHIELD_LOW_MANA_SHOTS, now);
    const facingThreat = () =>
      threat
        ? threat.position.clone().sub(position).setY(0).normalize()
        : bot.cameraDirection.clone().setY(0).normalize();

    if (bot.shieldUp) {
      const expired = now >= state.shieldUntil;
      const pastMinimum = now >= state.shieldMinUntil;
      if (expired || (pastMinimum && (!threat || (readyToFire && !lowMana)))) {
        state.nextShieldAt =
          now + (lowMana ? BOT_SHIELD_COOLDOWN_LOW_MANA_MS : randomBetween(BOT_SHIELD_COOLDOWN_MIN_MS, BOT_SHIELD_COOLDOWN_MAX_MS));
        state.shieldUntil = 0;
        await this.combatService.setShield(roomId, botId, false, server);
        return null;
      }
      return facingThreat();
    }

    if (!threat || now < state.nextShieldAt) return null;
    const distance = position.distanceTo(threat.position);
    const chance = lowMana ? 1 : distance <= BOT_SHIELD_CLOSE_RADIUS ? chanceClose : BOT_SHIELD_CHANCE_FAR;
    if (Math.random() >= chance) return null;

    const hold = lowMana
      ? randomBetween(BOT_SHIELD_HOLD_LOW_MANA_MIN_MS, BOT_SHIELD_HOLD_LOW_MANA_MAX_MS)
      : randomBetween(BOT_SHIELD_HOLD_MIN_MS, BOT_SHIELD_HOLD_MAX_MS);
    state.shieldUntil = now + hold;
    state.shieldMinUntil = now + Math.min(hold, BOT_SHIELD_HOLD_MIN_MS);
    await this.combatService.setShield(roomId, botId, true, server);
    // Refused (stunned or died meanwhile): nothing to face.
    return this.combatService.isStunned(botId) ? null : facingThreat();
  }

  // ── Stun traps ───────────────────────────────────────────────────────────────

  /**
   * Drops a stun trap at the bot's feet, same rules as a player (TrapsService
   * charges the mana and keeps just one trap per owner). At most one per
   * BOT_TRAP_INTERVAL. 'flee': a chaser is on the bot's heels, so the trap goes
   * down behind it. 'patrol': a small chance while idle near a flask, where
   * other players are bound to pass; keeps some mana back for fireballs.
   */
  private async maybeDropTrap(
    roomId: string,
    botId: string,
    position: Vector3,
    state: BotState,
    entities: [string, Player][],
    now: number,
    kind: 'flee' | 'patrol',
    server: Server,
  ): Promise<void> {
    if (now < state.nextTrapAt) return;
    const reserve = kind === 'patrol' ? BOT_TRAP_PATROL_MANA_RESERVE : 0;
    if (!this.manaService.canSpend(botId, TRAP_MANA_COST + reserve, now)) return;

    if (kind === 'flee') {
      const chased = entities.some(
        ([id, e]) => id !== botId && !e.isDead && position.distanceTo(e.position) <= BOT_TRAP_CHASER_RADIUS,
      );
      if (!chased) return;
    } else {
      if (Math.random() >= BOT_TRAP_PATROL_CHANCE) return;
      const flask = this.potionsService.nearestSpot(roomId, position.x, position.z, ['heal', 'mana'], BOT_TRAP_PATROL_FLASK_RADIUS);
      if (!flask) return;
    }

    state.nextTrapAt = now + randomBetween(BOT_TRAP_INTERVAL_MIN_MS, BOT_TRAP_INTERVAL_MAX_MS);
    await this.trapsService.place(roomId, botId, server);
  }

  // ── Fireball knockback ───────────────────────────────────────────────────────

  /**
   * Bots have no client to run the push, so it is played out here: queued
   * impulses (CombatService.queueKnockback) become a horizontal velocity that
   * moves the bot a little each tick while it decays. The walk respects the
   * cliff climb limit and trunks, and the bot is re-snapped to the ground, so a
   * blast never leaves it somewhere it could not have walked. The vertical part
   * of the impulse is dropped (bots always stand on the terrain). Returns the
   * bot as it now stands.
   */
  private async applyKnockback(roomId: string, botId: string, bot: Player, state: BotState, server: Server): Promise<Player> {
    const impulse = this.combatService.takeKnockback(botId);
    if (impulse) {
      state.knockback.x += impulse.x;
      state.knockback.z += impulse.z;
    }
    if (state.knockback.lengthSq() < 1) {
      state.knockback.set(0, 0, 0);
      return bot;
    }

    const dt = BOT_TICK_MS / 1000;
    const delta = state.knockback.clone().multiplyScalar(dt);
    state.knockback.multiplyScalar(BOT_KNOCKBACK_DECAY);

    let position = this.walkOnTerrain(bot.position, delta).position;
    position = this.physicsService.resolveGroundObstacles(position, PLAYER_RADIUS);
    position.y = this.terrainService.getHeight(position.x, position.z) + PLAYER_HEIGHT;

    const velocity = delta.clone().divideScalar(dt);
    const { nearbySocketIds } = await this.movementService.process(botId, roomId, position, velocity, bot.cameraDirection);
    for (const id of nearbySocketIds) {
      server.to(id).emit('playerMoved', {
        id: botId,
        username: bot.username,
        position,
        velocity,
        cameraDirection: bot.cameraDirection,
      });
    }
    return { ...bot, position };
  }

  // ── Terrain walking ──────────────────────────────────────────────────────────

  // Bots move several units per tick, so a move is walked in steps no longer
  // than this, each checked against the climb limit (same rule as the player).
  private static readonly WALK_SUBSTEP = 1.2;

  /**
   * Walks `from` along the horizontal `delta`, one short step at a time, never
   * climbing more than the shared climb limit allows. A cliff in the way is
   * slid along; if even that is refused the bot stops there. Returns where it
   * ended up (Y not updated: callers re-snap to the terrain).
   */
  private walkOnTerrain(from: Vector3, delta: Vector3): { position: Vector3; moved: number } {
    const total = Math.hypot(delta.x, delta.z);
    const position = from.clone();
    if (total < 1e-6) return { position, moved: 0 };

    const steps = Math.max(1, Math.ceil(total / BotsService.WALK_SUBSTEP));
    const sx = delta.x / steps;
    const sz = delta.z / steps;
    for (let i = 0; i < steps; i++) {
      // Bots stand on the ground, so their feet are at the ground height here.
      const feetY = this.terrainService.getHeight(position.x, position.z);
      const step = climbStep(feetY, position.x, position.z, sx, sz);
      if (step.dx === 0 && step.dz === 0) break;
      position.x += step.dx;
      position.z += step.dz;
    }
    return { position, moved: Math.hypot(position.x - from.x, position.z - from.z) };
  }

  /**
   * One tick of bot movement toward `direction` (unit, horizontal) at `speed`
   * units per tick, honoring cliffs. When a cliff stops the bot (it covered
   * under a quarter of the intended distance) it picks a new heading that is
   * actually walkable and follows it for a second or two before turning back
   * toward its goal, so bots never grind against a cliff face.
   */
  private moveOnTerrain(bot: Player, state: BotState, direction: Vector3, speed: number, now: number): Vector3 {
    let heading = direction;
    if (state.detourDir && now < state.detourUntil) heading = state.detourDir;
    else state.detourDir = null;

    // Haste elixir.
    speed *= this.potionsService.speedMultiplier(bot.socketId);
    const intended = heading.clone().setY(0).multiplyScalar(speed);
    const result = this.walkOnTerrain(bot.position, intended);

    if (result.moved < speed * 0.25) {
      const detour = this.pickWalkableHeading(bot.position, heading, speed);
      if (detour) {
        state.detourDir = detour;
        state.detourUntil = now + randomBetween(1500, 3000);
      }
    }
    return result.position;
  }

  /** A heading away from `blocked` along which the bot can actually walk, or null if boxed in. */
  private pickWalkableHeading(from: Vector3, blocked: Vector3, speed: number): Vector3 | null {
    const base = Math.atan2(blocked.x, blocked.z);
    // Sideways first (hugging the cliff), then back-ish; random side each time.
    const offsets = [90, 135, 60, 180, 120, 30].map((deg) => (deg * Math.PI) / 180);
    const side = Math.random() < 0.5 ? 1 : -1;
    for (const offset of offsets) {
      for (const sign of [side, -side]) {
        const angle = base + offset * sign;
        const heading = new Vector3(Math.sin(angle), 0, Math.cos(angle));
        const probe = this.walkOnTerrain(from, heading.clone().multiplyScalar(speed * 2));
        if (probe.moved >= speed * 2 * 0.8) return heading;
      }
    }
    return null;
  }

  // Straight-line direction pointing away from the fight (the player
  // cluster), with a random fallback for the edge case where a bot IS the
  // cluster centroid (e.g. it's alone in the room).
  private computeFleeDirection(position: Vector3, cluster: Vector3): Vector3 {
    const direction = position.clone().sub(cluster);
    direction.y = 0;

    if (direction.lengthSq() < 0.01) {
      direction.set(Math.random() - 0.5, 0, Math.random() - 0.5);
    }

    return direction.normalize();
  }

  // Perturbs an aim direction by a small random cone so bots don't land
  // pixel-perfect shots every time. errorMaxRad is per-bot, scaled by
  // BOT_VENGEANCE_RATE at spawn (see BotState.aimErrorMaxRad).
  private applyAimError(direction: Vector3, errorMaxRad: number): Vector3 {
    const errorX = (Math.random() - 0.5) * 2 * errorMaxRad;
    const errorY = (Math.random() - 0.5) * 2 * errorMaxRad;

    return direction
      .clone()
      .applyAxisAngle(new Vector3(0, 1, 0), errorX)
      .applyAxisAngle(new Vector3(1, 0, 0), errorY)
      .normalize();
  }

  onModuleDestroy(): void {
    for (const interval of this.roomIntervals.values()) clearInterval(interval);
    this.roomIntervals.clear();
  }
}
