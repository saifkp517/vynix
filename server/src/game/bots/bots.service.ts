import { countTeams, sameTeam, TEAMS, type Team } from '../../../../shared/teams';
import { PotionsService } from '../combat/potions.service';
import type { PotionType } from '../../../../shared/potions';

// Bots go for a potion within this distance while roaming.
const BOT_POTION_SEEK_RADIUS = 20;
// A bot below BOT_LOW_MANA looks for a mana box this far while roaming, and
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
// Out of mana = can't afford this many attacks.
const BOT_SHIELD_LOW_MANA_SHOTS = 2;
// Held for a random time in this range (longer when out of mana), never
// dropped before the minimum, and not re-raised for a cooldown.
const BOT_SHIELD_HOLD_MIN_MS = 500;
const BOT_SHIELD_HOLD_MAX_MS = 2000;
const BOT_SHIELD_HOLD_LOW_MANA_MIN_MS = 1500;
const BOT_SHIELD_HOLD_LOW_MANA_MAX_MS = 3000;
const BOT_SHIELD_COOLDOWN_MIN_MS = 1500;
const BOT_SHIELD_COOLDOWN_MAX_MS = 4000;
const BOT_SHIELD_COOLDOWN_LOW_MANA_MS = 500;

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
import { StompService } from '../combat/stomp.service';
import { TerrainService } from '../terrain/terrain.service';
import { RoomsService } from '../rooms/rooms.service';
import { FIREBALL_MANA_COST, MANA_MAX } from '../../../../shared/mana';
import { STOMP_COOLDOWN_MS, STOMP_MANA_COST, type Role } from '../../../../shared/roles';
import { climbStep, MAP_HALF_EXTENT, SPAWN_WALL_MARGIN } from '../../../../shared/terrain';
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
  BOT_STOMPER_CHANCE,
  BOT_STOMPER_HOLD_DISTANCE_MIN,
  BOT_STOMPER_HOLD_DISTANCE_MAX,
  BOT_STOMP_RANGE,
  BOT_LEAP_HEIGHT,
  BOT_REACTION_DELAY_MIN_MS,
  BOT_REACTION_DELAY_MAX_MS,
  BOT_FIREBALL_COOLDOWN_EXTRA_MAX_MS,
  BOT_KNOCKBACK_DECAY,
  BOT_AIM_LEAD_WINDOW_MS,
  BOT_AIM_ERROR_MAX_RAD,
  BOT_ROAM_OFFSET_RADIUS,
  BOT_MAX_ENGAGERS_PER_TARGET,
  BOT_FIGHT_HEALTH,
  BOT_FIGHT_BACK_HEALTH,
  BOT_RECOVERED_HEALTH,
  BOT_DANGER_RADIUS,
  BOT_FLEE_SAFE_DISTANCE,
  BOT_RETREAT_AWARE_RADIUS,
  BOT_CALM_SPEED_FACTOR,
  BOT_CALM_TURN_MAX_RAD,
  BOT_CALM_TURN_MS,
  BOT_EDGE_MARGIN,
  BOT_RETREAT_SHIELD_MIN_MS,
  BOT_VENGEANCE_RATE,
  BOT_TEAM_FILL_TARGET,
} from './bots.constants';

/** Mana one attack costs a bot, by its role. */
const attackCost = (bot: Player) => (bot.role === 'stomper' ? STOMP_MANA_COST : FIREBALL_MANA_COST);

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
//
// RECOVERING is a bot at or below BOT_FIGHT_HEALTH (or healing back up to
// BOT_RECOVERED_HEALTH): it keeps away from fights while the regen tick heals
// it, and never stands still. It stays RECOVERING even while it turns on
// someone who comes at it (state.fightingBack), so it doesn't go back to
// hunting on its own before it is healthy.
type BotFsmState = 'ROAMING' | 'HUNTING' | 'ENGAGED' | 'RECOVERING';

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
  aimErrorMaxRad: number;
  roamOffset: Vector3;
  nextThinkAt: number;
  lastFiredAt: number;
  // Stompers only: a slam under way, and when it left the ground. See tickSlam.
  slam: { phase: 'up' | 'down'; startedAt: number } | null;
  targetAcquiredAt: number;
  /** Making room for a real player: gone on the next tick. */
  leaving?: boolean;
  velocity: Vector3;
  // Horizontal speed (units per second) left over from fireball knockback;
  // decays every tick, see applyKnockback.
  knockback: Vector3;
  // RECOVERING only: healed enough (BOT_FIGHT_BACK_HEALTH) to fight whoever
  // comes at it. Stays set until health falls back to BOT_FIGHT_HEALTH.
  fightingBack: boolean;
  // RECOVERING only: heading (radians) of the calm walk while nobody is near,
  // and when it next turns.
  calmHeading: number;
  nextCalmTurnAt: number;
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
  // Matches whose teams are being filled (keyed by their tick loop); true: look again when done.
  private readonly balancing = new Map<NodeJS.Timeout, boolean>();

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
    private readonly stompService: StompService,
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

  /** Fills both sides of a match in teams with bots, and starts them playing. */
  fillTeams(roomId: string, server: Server): void {
    this.startTicking(roomId, server);
    void this.balanceTeams(roomId, server);
  }

  /**
   * Keeps the sides even: a side with a bot too many loses one at once, a side
   * short of players gets bots one at a time, like trickleBots. Call when a
   * real player joins or leaves; does nothing in a room without bots.
   */
  async balanceTeams(roomId: string, server: Server): Promise<void> {
    const match = this.roomIntervals.get(roomId);
    if (!match) return;
    try {
      if (this.balancing.has(match)) {
        this.balancing.set(match, true);
        await this.settleTeams(roomId);
        return;
      }
      this.balancing.set(match, true);
      while (this.balancing.get(match)) {
        this.balancing.set(match, false);
        while (await this.settleTeams(roomId)) {
          await delay(randomJoinDelay());
          // Over, or the room number is already someone else's.
          if (this.roomIntervals.get(roomId) !== match) return;
          const team = await this.settleTeams(roomId);
          if (team) await this.spawnBot(roomId, server, team);
        }
      }
      this.balancing.delete(match);
    } catch (err) {
      this.balancing.delete(match);
      console.error(`[Bots] Could not balance the teams in room ${roomId}:`, err);
    }
  }

  /** Sends surplus bots away and returns the side that needs one more, if any. */
  private async settleTeams(roomId: string): Promise<Team | null> {
    const players = Object.entries(await this.playersService.getAllPlayersFromRoom(roomId))
      .filter(([id]) => !this.botStates.get(id)?.leaving);
    const real = countTeams(players.map(([, p]) => p).filter((p) => !p.isBot));
    const seats = Math.max(BOT_TEAM_FILL_TARGET, real.blue, real.orange);

    const short = { blue: 0, orange: 0 };
    for (const team of TEAMS) {
      const side = players.filter(([, p]) => p.team === team);
      short[team] = seats - side.length;
      if (short[team] >= 0) continue;
      // Dead ones first: nobody sees those vanish.
      const bots = side.filter(([, p]) => p.isBot).sort(([, a], [, b]) => Number(b.isDead) - Number(a.isDead));
      for (const [id] of bots.slice(0, -short[team])) {
        const state = this.botStates.get(id);
        if (state) state.leaving = true;
      }
    }
    if (short.blue <= 0 && short.orange <= 0) return null;
    return short.blue > short.orange ? 'blue' : 'orange';
  }

  /** Takes one bot out of a running match, as if it had quit. */
  private async removeBot(roomId: string, botId: string, username: string, server: Server): Promise<void> {
    this.botStates.delete(botId);
    this.botTargets.delete(botId);
    this.physicsService.removeFromGrid(botId);
    this.fireballService.forgetCaster(botId);
    this.stompService.forgetPlayer(botId);
    this.combatService.forgetPlayer(botId, server);
    this.potionsService.forgetPlayer(botId, server);
    this.manaService.forgetPlayer(botId);
    await this.playersService.deletePlayer(roomId, botId);
    server.to(roomId).emit('playerLeft', { id: botId });
    server.to(roomId).emit('playerDisconnected', botId, username);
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
        this.stompService.forgetPlayer(id);
      }
    }
    this.stopRoom(roomId);
  }

  private async spawnBot(roomId: string, server: Server, team?: Team): Promise<void> {
    const botId = `${BOT_ID_PREFIX}${uuidv4()}`;
    let spawnPoint = team
      ? await this.physicsService.getRespawnPosition(roomId, botId, team)
      : await this.physicsService.getSpawnPosition(roomId);
    spawnPoint.y = this.terrainService.getHeight(spawnPoint.x, spawnPoint.z) + PLAYER_HEIGHT;
    spawnPoint = this.physicsService.resolveGroundObstacles(spawnPoint, PLAYER_RADIUS);

    const role: Role = Math.random() < BOT_STOMPER_CHANCE ? 'stomper' : 'wizard';
    const stomper = role === 'stomper';

    const bot: Player = {
      socketId: botId,
      role,
      team,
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
      lastHitAt: Date.now(), // a fresh bot heals only after the usual quiet spell, like a player
      shieldUp: false,
    };

    await this.playersService.setPlayerInRoom(bot);
    this.physicsService.updatePlayerCell(roomId, botId, spawnPoint);

    this.botStates.set(botId, {
      fsmState: 'ROAMING',
      // A stomper has to reach its target, so it is always one of the fast ones.
      moveSpeed: stomper ? BOT_MOVE_SPEED_MAX : randomBetween(BOT_MOVE_SPEED_MIN, BOT_MOVE_SPEED_MAX),
      // Not scaled by BOT_VENGEANCE_RATE — see constants file. Detection
      // range is what keeps fights 1-on-1 regardless of aggression level.
      engagementRadius: randomBetween(BOT_ENGAGEMENT_RADIUS_MIN, BOT_ENGAGEMENT_RADIUS_MAX),
      holdDistance: stomper
        ? randomBetween(BOT_STOMPER_HOLD_DISTANCE_MIN, BOT_STOMPER_HOLD_DISTANCE_MAX)
        : randomBetween(BOT_HOLD_DISTANCE_MIN, BOT_HOLD_DISTANCE_MAX),
      reactionDelayMs: randomBetween(BOT_REACTION_DELAY_MIN_MS, BOT_REACTION_DELAY_MAX_MS),
      // The server enforces each role's cooldown for everyone; bots add a
      // per-bot extra so they do not all cast on the same beat.
      fireCooldownMs:
        (stomper ? STOMP_COOLDOWN_MS : FIREBALL_COOLDOWN_MS) +
        randomBetween(0, BOT_FIREBALL_COOLDOWN_EXTRA_MAX_MS) / BOT_VENGEANCE_RATE,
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
      slam: null,
      targetAcquiredAt: 0,
      velocity: new Vector3(0, 0, 0),
      knockback: new Vector3(0, 0, 0),
      fightingBack: false,
      calmHeading: Math.random() * Math.PI * 2,
      nextCalmTurnAt: 0,
      detourDir: null,
      detourUntil: 0,
      shieldUntil: 0,
      shieldMinUntil: 0,
      nextShieldAt: 0,
    });

    server.to(roomId).emit('playerJoined', {
      id: botId,
      username: bot.username,
      role,
      team,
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
    // Here, so that a bot is never removed while it is making its move.
    for (const [id, { username }] of Object.entries(players)) {
      if (!this.botStates.get(id)?.leaving) continue;
      delete players[id];
      await this.removeBot(roomId, id, username, server);
    }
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
    // bots per-tick, so bots can end up chasing or shooting other bots. A bot
    // only ever hears about its enemies: without teams, that is everyone.
    const cluster = this.computeClusterCentroid(entities.map(([, p]) => p));

    for (const [botId, bot] of bots) {
      const enemies = entities.filter(([, p]) => !sameTeam(bot.team, p.team));
      await this.tickBot(roomId, botId, bot, enemies, cluster, server);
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
    // Health check runs every tick, independent of think cadence, so a bot
    // never keeps fighting a tick past its threshold just because it wasn't
    // its turn to "think" — the instant it's low, it breaks off.
    this.updateRecovering(botId, bot, state);

    // A slam under way is finished whatever its health says: it can't be called off.
    if (state.slam && (await this.tickSlam(roomId, botId, bot, state, now, server))) return;

    // Retreating (not healed enough to fight back): no target scan, no
    // chasing, just get away. See tickRecovery.
    if (state.fsmState === 'RECOVERING' && !state.fightingBack) {
      await this.tickRecovery(roomId, botId, bot, state, entities, server);
      return;
    }
    const recovering = state.fsmState === 'RECOVERING';

    // ---- ROAMING / HUNTING / ENGAGED ----

    // A recovering bot only takes on someone who has come close (the same
    // distance that makes a retreating bot raise its shield), not anyone in
    // its wider hunting range.
    const engageRadius = recovering ? BOT_DANGER_RADIUS : state.engagementRadius;
    const isEngageable = (id: string, entity: Player): number | null => {
      if (id === botId || entity.isDead) return null;

      const distance = bot.position.distanceTo(entity.position);
      if (distance > engageRadius) return null;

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

    // Healed enough to fight but nobody in front of it: keep away from fights.
    if (recovering && !nearestTarget) {
      await this.tickRecovery(roomId, botId, bot, state, entities, server);
      return;
    }

    let newPosition = bot.position.clone();
    let velocity = new Vector3(0, 0, 0);
    const lowMana = !this.manaService.canSpend(botId, BOT_LOW_MANA, now);

    if (nearestTarget) {
      // Locked on someone — chase them if they drift back out past hold
      // distance, otherwise hold and just shoot. Never gives up until dead,
      // out of range, or terrain breaks line of sight (handled above).
      if (!recovering) state.fsmState = nearestTarget.distance > state.holdDistance ? 'HUNTING' : 'ENGAGED';

      // Out of mana and a mana box close by: go for it (it can't cast anyway).
      const manaBox = lowMana
        ? this.potionsService.nearestSpot(roomId, bot.position.x, bot.position.z, ['mana'], BOT_MANA_FIGHT_RADIUS)
        : null;

      if (manaBox) {
        const toBox = new Vector3(manaBox.x - bot.position.x, 0, manaBox.z - bot.position.z);
        if (toBox.length() > 1) {
          newPosition = this.moveOnTerrain(bot, state, toBox.normalize(), state.moveSpeed, now);
          velocity = newPosition.clone().sub(bot.position).setY(0);
        }
      } else if (nearestTarget.distance > state.holdDistance && (!recovering || bot.role === 'stomper')) {
        // (A recovering wizard holds its ground: it fights what comes at it, it doesn't chase.
        // A stomper can't fight from there, so it closes in on whoever is that near.)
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
      // Detour for a potion if one is close by: heal only when hurt, mana only
      // when not full (a full bot can't pick it up and would sit on it).
      const wanted: PotionType[] = ['speed', 'poison', 'invincible'];
      if (bot.health < 80) wanted.push('heal');
      if (this.manaService.manaOf(botId, now) < MANA_MAX) wanted.push('mana');
      // Out of mana: the mana box is worth a longer walk than anything else.
      const potion =
        (lowMana
          ? this.potionsService.nearestSpot(roomId, bot.position.x, bot.position.z, ['mana'], BOT_MANA_SEEK_RADIUS)
          : null) ??
        this.potionsService.nearestSpot(roomId, bot.position.x, bot.position.z, wanted, BOT_POTION_SEEK_RADIUS);
      const roamTarget = potion ? new Vector3(potion.x, bot.position.y, potion.z) : cluster.clone().add(state.roamOffset);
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
    const inReach = !!nearestTarget && (bot.role !== 'stomper' || nearestTarget.distance <= BOT_STOMP_RANGE);
    const readyToFire =
      inReach &&
      now - state.targetAcquiredAt >= state.reactionDelayMs &&
      now - state.lastFiredAt >= state.fireCooldownMs &&
      this.manaService.canSpend(botId, attackCost(bot), now);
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

    await this.movementService.move(server, roomId, { id: botId, username: bot.username }, newPosition, velocity, cameraDirection);

    if (!nearestTarget) return;

    // Shielded bots can't attack (the server refuses): hold fire.
    if (shieldFacing) return;

    // Human-like reaction time before the first shot of an engagement, then
    // a tight per-bot cooldown between subsequent shots — every tick once
    // engaged, not paced to the (much slower) think cadence, so a locked-on
    // bot reads as relentless rather than taking occasional potshots.
    // Out of mana it holds fire too (no cast attempt, no cooldown spent).
    if (!readyToFire) return;
    state.lastFiredAt = now;

    if (bot.role === 'stomper') {
      await this.leap(roomId, botId, bot, newPosition, cameraDirection, state, now, server);
      return;
    }

    await this.castAt(roomId, botId, bot, newPosition, nearestTarget.id, nearestTarget.player, server);
  }

  /** Starts a stomper's slam: straight up from where it stands. tickSlam does the rest. */
  private async leap(
    roomId: string,
    botId: string,
    bot: Player,
    from: Vector3,
    look: Vector3,
    state: BotState,
    now: number,
    server: Server,
  ): Promise<void> {
    state.slam = { phase: 'up', startedAt: now };
    const top = from.clone().setY(from.y + BOT_LEAP_HEIGHT);
    await this.movementService.move(server, roomId, { id: botId, username: bot.username }, top, new Vector3(), look);
    this.stompService.startSlam(botId); // the server measures the drop from here
  }

  /**
   * The rest of a slam, one step per tick: come down, then stomp. The stomp waits
   * a tick so that on players' screens (which smooth movement) the bot has landed.
   * False if the slam is stale (the bot died in the middle of it), which drops it.
   */
  private async tickSlam(roomId: string, botId: string, bot: Player, state: BotState, now: number, server: Server): Promise<boolean> {
    const slam = state.slam!;
    if (now - slam.startedAt > BOT_TICK_MS * 6) {
      state.slam = null;
      return false;
    }
    if (slam.phase === 'up') {
      slam.phase = 'down';
      const ground = bot.position.clone();
      ground.y = this.terrainService.getHeight(ground.x, ground.z) + PLAYER_HEIGHT;
      await this.movementService.move(server, roomId, { id: botId, username: bot.username }, ground, new Vector3(), bot.cameraDirection);
      return true;
    }
    state.slam = null;
    state.lastFiredAt = now; // the cooldown runs between landings
    await this.stompService.stomp(roomId, { id: botId, username: bot.username, isBot: true }, server);
    return true;
  }

  /**
   * Casts a fireball at where `target` will be when it arrives: the target's
   * velocity (estimated from its position history) times the flight time, solved
   * with a couple of fixed-point passes.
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
      // Flight time to the current aim point.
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

  /**
   * Moves a bot in or out of RECOVERING, from its health alone. In at or below
   * BOT_FIGHT_HEALTH (it drops its target); out once healed to
   * BOT_RECOVERED_HEALTH. In between, it turns on whoever comes at it from
   * BOT_FIGHT_BACK_HEALTH up, and is a retreater again as soon as a hit takes it
   * back under BOT_FIGHT_HEALTH. Dead bots are not ticked, and a bot that
   * respawned at 100 leaves the state on its first tick.
   */
  private updateRecovering(botId: string, bot: Player, state: BotState): void {
    if (bot.health <= 0) return;
    if (state.fsmState !== 'RECOVERING') {
      if (bot.health > BOT_FIGHT_HEALTH) return;
      state.fsmState = 'RECOVERING';
      state.fightingBack = false;
      this.botTargets.delete(botId);
      return;
    }
    if (bot.health >= BOT_RECOVERED_HEALTH) {
      state.fsmState = 'ROAMING';
      state.fightingBack = false;
    } else if (bot.health <= BOT_FIGHT_HEALTH) {
      state.fightingBack = false;
    } else if (bot.health >= BOT_FIGHT_BACK_HEALTH) {
      state.fightingBack = true;
    }
  }

  /**
   * One tick of a RECOVERING bot that is not fighting. The health itself comes
   * back by CombatService.tickRegen, the same as for a player; this only keeps
   * the bot out of trouble meanwhile, and always moving.
   *  - Someone within BOT_DANGER_RADIUS and health at or below BOT_FIGHT_HEALTH:
   *    shield up, facing the closest one (re-aimed every tick as it changes),
   *    backing away at full speed. It lets the shield go once nobody is within
   *    BOT_FLEE_SAFE_DISTANCE.
   *  - Anyone within BOT_FLEE_SAFE_DISTANCE: sprint away, no shield.
   *  - Everyone farther: a calm walk, away from them if any are in range,
   *    otherwise a slow wander.
   * Which way is "away" is worked out fresh each tick from everyone near, the
   * closer ones weighing more, bent back from the mountain wall.
   */
  private async tickRecovery(
    roomId: string,
    botId: string,
    bot: Player,
    state: BotState,
    entities: [string, Player][],
    server: Server,
  ): Promise<void> {
    const now = Date.now();
    const closest = this.findClosestEnemy(botId, bot.position, entities);
    const shielding =
      !state.fightingBack &&
      !!closest &&
      closest.distance <= (bot.shieldUp ? BOT_FLEE_SAFE_DISTANCE : BOT_DANGER_RADIUS);

    const sprint = !!closest && closest.distance < BOT_FLEE_SAFE_DISTANCE;
    const direction = this.retreatDirection(bot.position, botId, entities, state, now);
    const speed = state.moveSpeed * (sprint ? 1 : BOT_CALM_SPEED_FACTOR);

    let newPosition = this.moveOnTerrain(bot, state, direction, speed, now);
    const velocity = newPosition.clone().sub(bot.position).setY(0);
    newPosition = this.physicsService.resolveGroundObstacles(newPosition, PLAYER_RADIUS);
    newPosition.y = this.terrainService.getHeight(newPosition.x, newPosition.z) + PLAYER_HEIGHT;
    state.velocity = velocity;

    // The shield's arc is centred on cameraDirection, which is independent of
    // where the bot walks, so it can face the enemy and back away from it.
    let cameraDirection: Vector3;
    if (shielding && closest) {
      cameraDirection = closest.player.position.clone().sub(newPosition).normalize();
      if (!bot.shieldUp) {
        state.shieldMinUntil = now + BOT_RETREAT_SHIELD_MIN_MS;
        // No hold timer of its own: the retreat lowers it, and once it is over
        // updateShield sees an expired shield and drops it so the bot can cast.
        state.shieldUntil = 0;
        await this.combatService.setShield(roomId, botId, true, server);
      }
    } else {
      cameraDirection = direction.clone();
      if (bot.shieldUp && now >= state.shieldMinUntil) {
        state.nextShieldAt = now;
        await this.combatService.setShield(roomId, botId, false, server);
      } else if (bot.shieldUp) {
        cameraDirection = closest
          ? closest.player.position.clone().sub(newPosition).normalize()
          : bot.cameraDirection;
      }
    }

    await this.movementService.move(server, roomId, { id: botId, username: bot.username }, newPosition, velocity, cameraDirection);
  }

  /** The nearest living enemy (player or bot) to `from`, whatever it is looking at, or null. */
  private findClosestEnemy(
    botId: string,
    from: Vector3,
    entities: [string, Player][],
  ): { id: string; player: Player; distance: number } | null {
    let best: { id: string; player: Player; distance: number } | null = null;
    for (const [id, entity] of entities) {
      if (id === botId || entity.isDead) continue;
      const distance = from.distanceTo(entity.position);
      if (!best || distance < best.distance) best = { id, player: entity, distance };
    }
    return best;
  }

  /**
   * Unit horizontal heading for a recovering bot: away from everyone within
   * BOT_RETREAT_AWARE_RADIUS (each pushing with the inverse of its distance, so
   * the nearest one decides), bent toward the middle of the map near the
   * mountain wall. With nobody in range it follows a slowly turning wander
   * heading instead.
   */
  private retreatDirection(position: Vector3, botId: string, entities: [string, Player][], state: BotState, now: number): Vector3 {
    const away = new Vector3();
    for (const [id, entity] of entities) {
      if (id === botId || entity.isDead) continue;
      const dx = position.x - entity.position.x;
      const dz = position.z - entity.position.z;
      const distance = Math.hypot(dx, dz);
      if (distance > BOT_RETREAT_AWARE_RADIUS) continue;
      if (distance < 0.5) {
        // On top of each other: any way is away.
        away.x += Math.random() - 0.5;
        away.z += Math.random() - 0.5;
        continue;
      }
      away.x += dx / distance / distance;
      away.z += dz / distance / distance;
    }

    let heading: Vector3;
    if (away.lengthSq() > 1e-12) {
      heading = away.normalize();
    } else {
      if (now >= state.nextCalmTurnAt) {
        state.nextCalmTurnAt = now + BOT_CALM_TURN_MS;
        state.calmHeading += randomBetween(-BOT_CALM_TURN_MAX_RAD, BOT_CALM_TURN_MAX_RAD);
      }
      heading = new Vector3(Math.sin(state.calmHeading), 0, Math.cos(state.calmHeading));
    }

    // Near the mountain wall: the part of the heading that runs into it is
    // taken out, more of it the closer the bot is, and a little pull toward
    // the middle is added. If that leaves nothing pointing away from the
    // enemy (it is straight between the bot and the wall), slide along the
    // wall instead of turning back toward the enemy.
    const wall = MAP_HALF_EXTENT - SPAWN_WALL_MARGIN;
    const wanted = heading.clone();
    for (const axis of ['x', 'z'] as const) {
      const into = Math.abs(position[axis]) - (wall - BOT_EDGE_MARGIN);
      if (into <= 0) continue;
      const side = Math.sign(position[axis]);
      const closeness = Math.min(1, into / BOT_EDGE_MARGIN);
      heading[axis] -= side * Math.max(0, side * heading[axis]) * closeness;
      heading[axis] -= side * 0.2 * closeness;
    }
    if (heading.lengthSq() < 1e-6 || heading.clone().normalize().dot(wanted) < 0.2) {
      const along = new Vector3(-wanted.z, 0, wanted.x);
      heading = along.dot(new Vector3(-position.x, 0, -position.z)) >= 0 ? along : along.negate();
    }
    return heading.setY(0).normalize();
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
   * Returns the direction to face while the shield is up (the blocking dome is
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
    const lowMana = !this.manaService.canSpend(botId, attackCost(bot) * BOT_SHIELD_LOW_MANA_SHOTS, now);
    const facingThreat = () =>
      threat
        ? threat.position.clone().sub(position).normalize()
        : bot.cameraDirection.clone().normalize();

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
    return facingThreat();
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
    await this.movementService.move(server, roomId, { id: botId, username: bot.username }, position, velocity, bot.cameraDirection);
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

    // Speed potion.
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
