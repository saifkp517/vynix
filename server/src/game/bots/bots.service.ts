import { countTeams, type RoomMode, sameTeam, TEAMS, type Team } from '../../../../shared/teams';
import { PotionsService } from '../combat/potions.service';
import type { PotionType } from '../../../../shared/potions';

// Bots go for a potion within this distance while roaming.
const BOT_POTION_SEEK_RADIUS = 20;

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
// Out of mana = can't afford this many fireballs.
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
import { FIREBALL_MANA_COST } from '../../../../shared/mana';
import { STOMP_COOLDOWN_MS, STOMP_MANA_COST } from '../../../../shared/stomp';
import { climbStep, isInsideMap, MAP_HALF_EXTENT, SPAWN_WALL_MARGIN } from '../../../../shared/terrain';
import { FIREBALL_COOLDOWN_MS, FIREBALL_SPEED, fireballLaunchDirection } from '../../../../shared/fireball';
import { type Player, PLAYER_HEIGHT, PLAYER_HITBOX_Y_OFFSET, PLAYER_RADIUS, isSpawnShielded } from '../players/players.types';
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
  BOT_SHIELD_SPEED_FACTOR,
  BOT_STRAFE_MIN_MS,
  BOT_STRAFE_MAX_MS,
  BOT_STRAFE_TURN_CHANCE,
  BOT_ENGAGEMENT_RADIUS_MIN,
  BOT_ENGAGEMENT_RADIUS_MAX,
  BOT_HOLD_DISTANCE_MIN,
  BOT_HOLD_DISTANCE_MAX,
  BOT_STOMP_RANGE,
  BOT_AIR_SPEED,
  BOT_DROP_ADVANTAGE,
  BOT_DROP_REACH,
  BOT_SLAM_AIM_ERROR_MIN,
  BOT_SLAM_AIM_ERROR_MAX,
  BOT_SLAM_HANG_MAX_TICKS,
  BOT_ROOM_MAX_AIRBORNE,
  BOT_ROOM_SLAM_GAP_MS,
  BOT_HEIGHT_SEEKER_SHARE,
  BOT_HEIGHT_KEENNESS_MIN,
  BOT_HEIGHT_KEENNESS_MAX,
  BOT_PERCH_RETHINK_MIN_MS,
  BOT_PERCH_RETHINK_MAX_MS,
  BOT_PERCH_TARGET_RANGE,
  BOT_PERCH_TIMEOUT_MS,
  BOT_PERCH_GIVE_UP_DAMAGE,
  BOT_CLIMB_SPEED,
  BOT_PERCH_SETTLE_MIN_MS,
  BOT_PERCH_SETTLE_MAX_MS,
  BOT_MAX_STEP_DOWN,
  BOT_SLAM_COOLDOWN_EXTRA_MAX_MS,
  BOT_KNOCKBACK_DECAY,
  BOT_AIM_LEAD_WINDOW_MS,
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
  BOT_LEAVE_WAIT_MS,
  BOT_STILL_FIGHTING_MS,
  botsWanted,
  kingHunters,
  teamBotsWanted,
} from './bots.constants';
import { advanceLeap, flyOut, isAirborne, isPathClear, type Leap, type LeapPlan, planLeap, stepAir, type World } from './bots.air';
import { pickAttack } from './bots.attack';
import { arenaLevel, type Difficulty, difficultyAt, shiftLevel } from './bots.difficulty';
import { PERCH_REACHED, pickPerch, walkRoute } from './bots.perch';

// A slam still unfinished after this long is dropped (the server's own limit is 5 s).
const SLAM_STALE_MS = 5000;
// More than the thickest canopy, to tell whether a spot is inside one.
const CANOPY_DEPTH = 18;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const randomJoinDelay = () =>
  BOT_JOIN_DELAY_MIN_MS +
  Math.random() * (BOT_JOIN_DELAY_MAX_MS - BOT_JOIN_DELAY_MIN_MS);
const randomBetween = (min: number, max: number) => min + Math.random() * (max - min);
const randomThinkInterval = () =>
  randomBetween(BOT_THINK_INTERVAL_MIN_MS, BOT_THINK_INTERVAL_MAX_MS);
/** Where one slam's aim is off by: a random spot around the target, up to `max` away. */
const randomMiss = (max: number) => {
  const angle = Math.random() * Math.PI * 2;
  const distance = randomBetween(max * 0.3, max);
  return { x: Math.cos(angle) * distance, z: Math.sin(angle) * distance };
};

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

// Per-bot personality/reaction traits, seeded once at spawn (how well it fights
// follows the arena's difficulty, see retune), plus the mutable bookkeeping needed to keep each bot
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
  // The arena's difficulty, which the three above and slamCooldownMs come from.
  difficulty: Difficulty;
  // Where this bot is in each range of the difficulty, 0 to 1, so bots differ at every level.
  rolls: { reaction: number; fire: number; slam: number; shield: number };
  roamOffset: Vector3;
  nextThinkAt: number;
  lastFiredAt: number;
  slamCooldownMs: number;
  lastSlamAt: number;
  // A slam under way: its flight, who it is for, and when it left the ground. See tickSlam.
  slam: { leap: Leap; targetId: string; startedAt: number } | null;
  roomId: string;
  // Slam traits: how often it goes for height (0 = never), how far its aim
  // may be off, and how long it hangs before falling.
  heightKeenness: number;
  slamAimError: number;
  slamHangTicks: number;
  // How far off the next slam is aimed, re-rolled after each.
  slamMiss: { x: number; z: number };
  // A climb under way, see planPerch. readyAt is set on arrival.
  perch: { point: Vector3; targetId: string; expiresAt: number; health: number; readyAt: number | null } | null;
  nextPerchAt: number;
  // Vertical speed while off the ground on a climb or a fall.
  vy: number;
  targetAcquiredAt: number;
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
  // Which way it circles its target (1 or -1), and when it may next turn. See strafe.
  strafeSide: number;
  nextStrafeTurnAt: number;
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
  // Arenas that bots are joining right now (keyed by their tick loop).
  private readonly balancing = new Set<NodeJS.Timeout>();
  private readonly roomModes = new Map<string, RoomMode>();
  // How well each arena's bots fight right now, 0 to 3 (bots.difficulty.ts).
  private readonly roomLevels = new Map<string, number>();
  // Arenas with a bot too many that is still fighting, and since when.
  private readonly surplusSince = new Map<string, number>();
  // Per room, so its bots don't leap on the same beat or all search on one tick.
  private readonly roomLastLeapAt = new Map<string, number>();
  private readonly roomLastSearchAt = new Map<string, number>();
  private readonly world: World = { height: (x, z) => this.terrainService.getHeight(x, z) };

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
   * Starts the bots of an arena. Its first ones are there before the player who
   * opened it gets in, so it reads as a match already going on; any that are
   * missing later join one at a time (see balance).
   */
  open(roomId: string, mode: RoomMode, server: Server): void {
    this.roomModes.set(roomId, mode);
    this.startTicking(roomId, server);
    try {
      for (let side = this.sideShortOfBots(roomId); side; side = this.sideShortOfBots(roomId)) {
        this.spawnBot(roomId, server, side === 'ffa' ? undefined : side, false);
      }
    } catch (err) {
      console.error(`[Bots] Could not fill room ${roomId}:`, err);
    }
    void this.balance(roomId, server);
  }

  /**
   * Keeps the right number of bots (see botsWanted). Bots that are missing join
   * one at a time; those too many leave as soon as they can be spared (see
   * dismissSurplus). Call when a real player joins or leaves; does nothing in a
   * room without bots.
   */
  async balance(roomId: string, server: Server): Promise<void> {
    const arena = this.roomIntervals.get(roomId);
    if (!arena) return;
    if (this.balancing.has(arena)) return; // it looks again before every bot
    this.balancing.add(arena);
    try {
      while (this.sideShortOfBots(roomId)) {
        await delay(randomJoinDelay());
        // Over, or the room number is already someone else's.
        if (this.roomIntervals.get(roomId) !== arena) return;
        const side = this.sideShortOfBots(roomId);
        if (side) this.spawnBot(roomId, server, side === 'ffa' ? undefined : side);
      }
    } catch (err) {
      console.error(`[Bots] Could not fill room ${roomId}:`, err);
    } finally {
      this.balancing.delete(arena);
    }
  }

  /** How many bots each side has and should have; one side called 'ffa' without teams. */
  private sides(roomId: string): { side: Team | 'ffa'; bots: [string, Player][]; wanted: number }[] {
    const players = Object.entries(this.playersService.getEveryoneInRoom(roomId));
    const real = players.map(([, p]) => p).filter((p) => !p.isBot);
    const bots = players.filter(([, p]) => p.isBot);
    if (this.roomModes.get(roomId) !== 'teams') return [{ side: 'ffa', bots, wanted: botsWanted(real.length) }];
    const wanted = teamBotsWanted(countTeams(real));
    return TEAMS.map((side) => ({ side, bots: bots.filter(([, p]) => p.team === side), wanted: wanted[side] }));
  }

  private sideShortOfBots(roomId: string): Team | 'ffa' | null {
    const [most] = this.sides(roomId)
      .map(({ side, bots, wanted }) => ({ side, short: wanted - bots.length }))
      .sort((a, b) => b.short - a.short);
    return most.short > 0 ? most.side : null;
  }

  /**
   * Sends away bots there are too many of: a dead one first (nobody sees it
   * vanish), then one that isn't fighting, lowest score first. If all of them
   * are fighting, waits for one to stop, BOT_LEAVE_WAIT_MS at most.
   */
  private dismissSurplus(roomId: string, server: Server, now = Date.now()): void {
    let waiting = false;
    for (const { bots, wanted } of this.sides(roomId)) {
      const surplus = bots.length - wanted;
      if (surplus <= 0) continue;
      const since = this.surplusSince.get(roomId) ?? now;
      this.surplusSince.set(roomId, since);
      const ready = bots
        .map(([id, bot]) => ({ id, bot, rank: bot.isDead ? 0 : this.isFighting(id, bot, now) ? 2 : 1 }))
        .filter(({ rank }) => rank < 2 || now - since >= BOT_LEAVE_WAIT_MS)
        .sort((a, b) => a.rank - b.rank || (a.bot.score ?? 0) - (b.bot.score ?? 0));
      for (const { id, bot } of ready.slice(0, surplus)) this.removeBot(roomId, id, bot.username, server);
      if (ready.length < surplus) waiting = true;
    }
    if (!waiting) this.surplusSince.delete(roomId);
  }

  private isFighting(id: string, bot: Player, now: number): boolean {
    const state = this.botStates.get(id);
    return (
      !!state && (state.fsmState === 'ENGAGED' || state.fightingBack || !!state.slam || now - (bot.lastFoughtAt ?? 0) < BOT_STILL_FIGHTING_MS)
    );
  }

  /** Takes one bot out of a running match, as if it had quit. */
  private removeBot(roomId: string, botId: string, username: string, server: Server): void {
    this.botStates.delete(botId);
    this.botTargets.delete(botId);
    this.physicsService.removeFromGrid(botId);
    this.fireballService.forgetCaster(botId);
    this.stompService.forgetPlayer(botId);
    this.combatService.forgetPlayer(botId, server);
    this.potionsService.forgetPlayer(botId, server);
    this.manaService.forgetPlayer(botId);
    this.playersService.deletePlayer(roomId, botId);
    this.combatService.updateTeamScores(roomId, server);
    server.to(roomId).emit('playerLeft', { id: botId });
    server.to(roomId).emit('playerDisconnected', botId, username);
    server.to(roomId).emit('roomNotice', { name: username, joined: false });
  }

  stopRoom(roomId: string): void {
    const interval = this.roomIntervals.get(roomId);
    if (interval) {
      clearInterval(interval);
      this.roomIntervals.delete(roomId);
    }
    this.roomLastLeapAt.delete(roomId);
    this.roomLastSearchAt.delete(roomId);
    this.roomModes.delete(roomId);
    this.roomLevels.delete(roomId);
    this.surplusSince.delete(roomId);
  }

  /**
   * Stops ticking a room and forgets its bots' in-memory state (target locks,
   * traits). Called when a room has no real players left — no point paying
   * CPU/network for bots fighting each other with nobody watching. The
   * bots' Player records go with RoomsService.removeRoom,
   * called by the caller alongside this.
   */
  destroyRoom(roomId: string): void {
    const players = this.playersService.getAllPlayersFromRoom(roomId);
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

  /** `announce`: tell the room it joined, as for a player. Not for those there from the start. */
  private spawnBot(roomId: string, server: Server, team?: Team, announce = true): void {
    const botId = `${BOT_ID_PREFIX}${uuidv4()}`;
    let spawnPoint = team
      ? this.physicsService.getRespawnPosition(roomId, botId, team)
      : this.physicsService.getSpawnPosition(roomId);
    spawnPoint.y = this.terrainService.getHeight(spawnPoint.x, spawnPoint.z) + PLAYER_HEIGHT;
    spawnPoint = this.physicsService.resolveGroundObstacles(spawnPoint, PLAYER_RADIUS);

    const bot: Player = {
      playerId: botId,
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
      life: 1,
    };

    this.playersService.setPlayerInRoom(bot);
    this.physicsService.updatePlayerCell(roomId, botId, spawnPoint);

    const difficulty = difficultyAt(this.levelOf(roomId));
    const rolls = { reaction: Math.random(), fire: Math.random(), slam: Math.random(), shield: Math.random() };
    this.botStates.set(botId, {
      fsmState: 'ROAMING',
      moveSpeed: randomBetween(BOT_MOVE_SPEED_MIN, BOT_MOVE_SPEED_MAX),
      engagementRadius: randomBetween(BOT_ENGAGEMENT_RADIUS_MIN, BOT_ENGAGEMENT_RADIUS_MAX),
      holdDistance: randomBetween(BOT_HOLD_DISTANCE_MIN, BOT_HOLD_DISTANCE_MAX),
      ...this.skillAt(difficulty, rolls),
      rolls,
      roamOffset: new Vector3(
        randomBetween(-BOT_ROAM_OFFSET_RADIUS, BOT_ROAM_OFFSET_RADIUS),
        0,
        randomBetween(-BOT_ROAM_OFFSET_RADIUS, BOT_ROAM_OFFSET_RADIUS),
      ),
      // Staggered first think so freshly spawned bots don't all sync up
      // with each other or with bots that joined earlier.
      nextThinkAt: Date.now() + Math.random() * randomThinkInterval(),
      lastFiredAt: 0,
      lastSlamAt: 0,
      slam: null,
      roomId,
      ...this.rollSlamTraits(),
      perch: null,
      nextPerchAt: 0,
      vy: 0,
      targetAcquiredAt: 0,
      velocity: new Vector3(0, 0, 0),
      knockback: new Vector3(0, 0, 0),
      fightingBack: false,
      calmHeading: Math.random() * Math.PI * 2,
      nextCalmTurnAt: 0,
      detourDir: null,
      detourUntil: 0,
      strafeSide: Math.random() < 0.5 ? 1 : -1,
      nextStrafeTurnAt: 0,
      shieldUntil: 0,
      shieldMinUntil: 0,
      nextShieldAt: 0,
    });

    server.to(roomId).emit('playerJoined', {
      id: botId,
      username: bot.username,
      team,
      position: spawnPoint,
      velocity: bot.velocity,
      health: bot.health,
      kills: 0,
      deaths: 0,
      isDead: false,
    });
    // Bots come and go like players, to those who play with them.
    if (announce) server.to(roomId).emit('roomNotice', { name: bot.username, joined: true });
    this.combatService.shieldSpawn(roomId, bot, server);
  }

  private rollSlamTraits(): Pick<BotState, 'heightKeenness' | 'slamAimError' | 'slamHangTicks' | 'slamMiss'> {
    const slamAimError = randomBetween(BOT_SLAM_AIM_ERROR_MIN, BOT_SLAM_AIM_ERROR_MAX);
    return {
      heightKeenness:
        Math.random() < BOT_HEIGHT_SEEKER_SHARE ? randomBetween(BOT_HEIGHT_KEENNESS_MIN, BOT_HEIGHT_KEENNESS_MAX) : 0,
      slamAimError,
      slamHangTicks: 1 + Math.floor(Math.random() * BOT_SLAM_HANG_MAX_TICKS),
      slamMiss: randomMiss(slamAimError),
    };
  }

  /** What a bot with these rolls is like at a difficulty. The server enforces each attack's cooldown for everyone; this comes on top. */
  private skillAt(
    difficulty: Difficulty,
    rolls: BotState['rolls'],
  ): Pick<BotState, 'difficulty' | 'reactionDelayMs' | 'fireCooldownMs' | 'slamCooldownMs' | 'aimErrorMaxRad'> {
    const between = (min: number, max: number, roll: number) => min + (max - min) * roll;
    const slamCooldownMs = STOMP_COOLDOWN_MS + rolls.slam * BOT_SLAM_COOLDOWN_EXTRA_MAX_MS;
    return {
      difficulty,
      reactionDelayMs: between(difficulty.reactionMinMs, difficulty.reactionMaxMs, rolls.reaction),
      fireCooldownMs: FIREBALL_COOLDOWN_MS + between(difficulty.fireExtraMinMs, difficulty.fireExtraMaxMs, rolls.fire),
      slamCooldownMs: difficulty.slams > 0 ? slamCooldownMs / difficulty.slams : Infinity,
      aimErrorMaxRad: difficulty.aimError,
    };
  }

  /** The level an arena's bots fight at; its players' own until the first tick. */
  private levelOf(roomId: string): number {
    const players = Object.values(this.playersService.getAllPlayersFromRoom(roomId));
    return this.roomLevels.get(roomId) ?? arenaLevel(players) ?? 0;
  }

  /** Moves an arena's level a little toward the average of its real players, and its bots with it. */
  private retune(roomId: string, entities: [string, Player][]): void {
    const was = this.levelOf(roomId);
    const target = arenaLevel(entities.map(([, p]) => p)) ?? was;
    const level = shiftLevel(was, target);
    if (level === this.roomLevels.get(roomId)) return;
    this.roomLevels.set(roomId, level);
    const difficulty = difficultyAt(level);
    for (const [id] of entities) {
      const state = this.botStates.get(id);
      if (state) Object.assign(state, this.skillAt(difficulty, state.rolls));
    }
  }

  private startTicking(roomId: string, server: Server): void {
    if (this.roomIntervals.has(roomId)) return;

    const interval = setInterval(() => {
      try {
        this.tickRoom(roomId, server);
      } catch (err) {
        console.error(`[Bots] tickRoom(${roomId}) threw:`, err);
      }
    }, BOT_TICK_MS);

    this.roomIntervals.set(roomId, interval);
  }

  private tickRoom(roomId: string, server: Server): void {
    // Here, so that a bot is never removed while it is making its move.
    this.dismissSurplus(roomId, server);
    const entities = Object.entries(this.playersService.getAllPlayersFromRoom(roomId));

    // Self-healing backstop: if a room somehow still has bots but no real
    // players (a missed disconnect event, a restart, a dev reload that never
    // fired handleDisconnect), the tick loop itself notices and tears the
    // room down instead of quietly grinding bot-vs-bot forever. This is the
    // same reap GameGateway.reapIfNoRealPlayersLeft does on disconnect — this
    // just covers every path that check can't see.
    // Someone who dropped may still return, so they count.
    const hasRealPlayer = Object.values(this.playersService.getEveryoneInRoom(roomId)).some((p) => !p.isBot);
    if (!hasRealPlayer) {
      this.destroyRoom(roomId);
      this.roomsService.removeRoom(roomId);
      return;
    }

    this.retune(roomId, entities);

    // Whatever a bot was doing in the air ended with it, and so did its fight:
    // a dead bot's lock would keep the others off its target until it is back.
    for (const [id, p] of entities) {
      if (!p.isDead) continue;
      this.dropFlight(id);
      this.botTargets.delete(id);
    }

    const bots = entities.filter(([, p]) => p.isBot && !p.isDead);
    if (bots.length === 0) return;

    // Cluster and engagement targets are treated identically for players and
    // bots per-tick, so bots can end up chasing or shooting other bots. A bot
    // only ever hears about its enemies: without teams, that is everyone.
    const cluster = this.computeClusterCentroid(entities.map(([, p]) => p));

    const maxHunters = difficultyAt(this.levelOf(roomId)).hunters;
    const kingId = this.combatService.kingOf(roomId)?.id;
    const kingPlayer = entities.find(([id]) => id === kingId)?.[1];
    const king = kingId && kingPlayer ? { id: kingId, hunters: Math.min(kingHunters(kingPlayer.lifeKills ?? 0), maxHunters) } : null;

    for (const [botId, bot] of bots) {
      if (bot.isDead) continue; // killed by another bot's turn just now
      // Shooting at someone who can't be hurt yet is a waste.
      const enemies = entities.filter(([, p]) => !sameTeam(bot.team, p.team) && !isSpawnShielded(p));
      this.tickBot(roomId, botId, bot, enemies, cluster, server, king);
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

  private tickBot(
    roomId: string,
    botId: string,
    bot: Player,
    entities: [string, Player][],
    cluster: Vector3,
    server: Server,
    king: { id: string; hunters: number } | null = null,
  ): void {
    const state = this.botStates.get(botId);
    if (!state) return; // spawned before this tick's state map was populated

    const now = Date.now();

    // A fireball blast pushes a bot before it decides anything else this tick.
    bot = this.applyKnockback(roomId, botId, bot, state, server);
    // Health check runs every tick, independent of think cadence, so a bot
    // never keeps fighting a tick past its threshold just because it wasn't
    // its turn to "think" — the instant it's low, it breaks off.
    this.updateRecovering(botId, bot, state);

    // A slam under way is finished whatever its health says: it can't be called off.
    if (state.slam && this.tickSlam(roomId, botId, bot, state, entities, now, server)) return;

    // A climb is for a fighting bot; one off the ground without one just falls.
    if (state.fsmState === 'RECOVERING') state.perch = null;
    if (!state.perch && isAirborne(bot.position, this.world)) {
      this.tickAirborne(roomId, botId, bot, state, bot.cameraDirection, server);
      return;
    }

    // Retreating (not healed enough to fight back): no target scan, no
    // chasing, just get away. See tickRecovery.
    if (state.fsmState === 'RECOVERING' && !state.fightingBack) {
      this.tickRecovery(roomId, botId, bot, state, entities, server);
      return;
    }
    const recovering = state.fsmState === 'RECOVERING';

    // ---- ROAMING / HUNTING / ENGAGED ----

    // A recovering bot only takes on someone who has come close (the same
    // distance that makes a retreating bot raise its shield), not anyone in
    // its wider hunting range.
    // A king several bots may hunt is noticed from as far as any bot can see.
    const engageRadiusFor = (id: string): number => {
      if (recovering) return BOT_DANGER_RADIUS;
      return id === king?.id && king.hunters > 1 ? BOT_ENGAGEMENT_RADIUS_MAX : state.engagementRadius;
    };
    const isEngageable = (id: string, entity: Player): number | null => {
      if (id === botId || entity.isDead) return null;

      const distance = bot.position.distanceTo(entity.position);
      // A target being climbed for stays one: the cliff itself may hide it
      // from the way up, and a perch can be a little past hunting range.
      const climbingFor = state.perch?.targetId === id;
      if (distance > engageRadiusFor(id) * (climbingFor ? 1.3 : 1)) return null;
      if (climbingFor) return distance;

      const aimPoint = entity.position.clone().setY(entity.position.y - PLAYER_HITBOX_Y_OFFSET);
      const direction = aimPoint.clone().sub(bot.position).normalize();
      if (this.physicsService.isPathOccluded(bot.position, direction, distance)) {
        return null; // in range but a cliff, hill, or trunk blocks line of sight
      }

      return distance;
    };

    // How many other bots are currently locked onto a given target — caps
    // pile-ons so no single entity (bot or real player) ever faces more than
    // BOT_MAX_ENGAGERS_PER_TARGET bots at once, the king aside (kingHunters).
    // Type-agnostic: bots and real players are treated identically for
    // targeting, no species preference.
    const engagerCounts = new Map<string, number>();
    for (const [otherBotId, targetId] of this.botTargets) {
      if (otherBotId === botId) continue;
      engagerCounts.set(targetId, (engagerCounts.get(targetId) ?? 0) + 1);
    }

    const hasRoom = (id: string): boolean =>
      (engagerCounts.get(id) ?? 0) < (id === king?.id ? king.hunters : BOT_MAX_ENGAGERS_PER_TARGET);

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
      // species preference, except that a king on a streak comes before
      // anyone. Skip anyone already swarmed by enough other bots so pile-ons
      // stay capped regardless of target type.
      for (const [id, entity] of entities) {
        const distance = isEngageable(id, entity);
        if (distance === null) continue;
        if (!hasRoom(id)) continue;
        if (id === king?.id && king.hunters > 1) {
          nearestTarget = { id, player: entity, distance };
          break;
        }

        if (!nearestTarget || distance < nearestTarget.distance) {
          nearestTarget = { id, player: entity, distance };
        }
      }

      if (nearestTarget) {
        this.botTargets.set(botId, nearestTarget.id);
        state.targetAcquiredAt = now;
      }
    }

    if (state.perch && this.givesUpClimb(botId, bot, state, nearestTarget, now)) state.perch = null;
    // Off the ground with nobody left to fight: come down first.
    if (!nearestTarget && isAirborne(bot.position, this.world)) {
      this.tickAirborne(roomId, botId, bot, state, bot.cameraDirection, server);
      return;
    }

    // Healed enough to fight but nobody in front of it: keep away from fights.
    if (recovering && !nearestTarget) {
      this.tickRecovery(roomId, botId, bot, state, entities, server);
      return;
    }

    // What it could do from where it stands now, decided before it moves.
    const reacted = !!nearestTarget && now - state.targetAcquiredAt >= state.reactionDelayMs;
    const slamReady =
      reacted && now - state.lastSlamAt >= state.slamCooldownMs && this.manaService.canSpend(botId, STOMP_MANA_COST, now);
    const leap =
      slamReady && this.roomCanLeap(roomId, now) ? this.considerLeap(bot, state, nearestTarget!, now) : null;
    const attack = nearestTarget
      ? pickAttack({
          distance: nearestTarget.distance,
          reacted,
          mana: this.manaService.manaOf(botId, now),
          fireReady: now - state.lastFiredAt >= state.fireCooldownMs,
          planning: !!state.perch,
          leap,
        })
      : null;

    if (attack === 'slam') {
      // A shield would call the slam off: down first, if it may be lowered yet.
      const held =
        bot.shieldUp &&
        this.updateShield(roomId, botId, bot, bot.position, state, entities, now, true, BOT_SHIELD_CHANCE_CLOSE, server);
      if (!held) {
        state.fsmState = recovering ? 'RECOVERING' : 'ENGAGED';
        state.slam = { leap: leap!.leap, targetId: nearestTarget!.id, startedAt: now };
        state.perch = null;
        this.roomLastLeapAt.set(roomId, now);
        this.tickSlam(roomId, botId, bot, state, entities, now, server);
        return;
      }
    } else if (slamReady && !recovering && !state.perch) {
      this.planPerch(roomId, botId, bot, state, nearestTarget!, now);
    }

    let newPosition = bot.position.clone();
    let velocity = new Vector3(0, 0, 0);
    let airborne = false;

    if (nearestTarget) {
      // Locked on someone — chase them if they drift back out past hold
      // distance, otherwise circle them while shooting. Never gives up until dead,
      // out of range, or terrain breaks line of sight (handled above).
      const climbing = state.perch || isAirborne(bot.position, this.world);
      if (!recovering) state.fsmState = climbing || nearestTarget.distance > state.holdDistance ? 'HUNTING' : 'ENGAGED';

      if (climbing) {
        ({ position: newPosition, velocity } = this.stepClimb(bot, state, now));
        airborne = true;
      } else if (nearestTarget.distance > state.holdDistance && !recovering) {
        // (A recovering bot only strafes: it fights what comes at it, it doesn't chase.)
        const toTarget = nearestTarget.player.position.clone().sub(bot.position);
        toTarget.y = 0;
        if (toTarget.length() > 0.1) {
          const direction = toTarget.normalize();
          newPosition = this.moveOnTerrain(bot, state, direction, state.moveSpeed * state.difficulty.fightSpeed, now);
          velocity = newPosition.clone().sub(bot.position).setY(0);
        }
      } else {
        newPosition = this.strafe(bot, state, nearestTarget.player.position, now);
        velocity = newPosition.clone().sub(bot.position).setY(0);
      }
    } else {
      state.fsmState = 'ROAMING';
      // Roam toward the king if he is on a streak and can be hunted by one
      // more, else toward the cluster centroid, plus this bot's own persistent
      // offset, so idle bots spread out instead of stacking on one point.
      // Runs every tick (not gated by think cadence) so idle bots are
      // always visibly drifting instead of freezing between long pauses.
      // Detour for a potion if one is close by. Health is worth it at any
      // health: it has no limit.
      const wanted: PotionType[] = ['speed', 'poison', 'invincible', 'heal'];
      const potion = this.potionsService.nearestSpot(roomId, bot.position.x, bot.position.z, wanted, BOT_POTION_SEEK_RADIUS);
      const prey = king && king.id !== botId && king.hunters > 1 && hasRoom(king.id) ? entityMap.get(king.id) : undefined;
      const roamTarget = potion
        ? new Vector3(potion.x, bot.position.y, potion.z)
        : (prey?.position ?? cluster).clone().add(state.roamOffset);
      const toRoamTarget = roamTarget.sub(bot.position);
      if (toRoamTarget.length() > 1) {
        const direction = toRoamTarget.normalize();
        newPosition = this.moveOnTerrain(bot, state, direction, state.moveSpeed, now);
        velocity = newPosition.clone().sub(bot.position).setY(0);
      }
    }

    if (!airborne) newPosition = this.standAt(bot, this.physicsService.resolveGroundObstacles(newPosition, PLAYER_RADIUS), state);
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
    const shieldFacing = this.updateShield(
      roomId,
      botId,
      bot,
      newPosition,
      state,
      entities,
      now,
      attack !== null,
      BOT_SHIELD_CHANCE_CLOSE,
      server,
    );
    if (shieldFacing) cameraDirection = shieldFacing;

    this.walk(server, roomId, bot, newPosition, velocity, cameraDirection);

    // Human-like reaction time before the first shot of an engagement, then
    // a tight per-bot cooldown between subsequent shots — every tick once
    // engaged, not paced to the (much slower) think cadence, so a locked-on
    // bot reads as relentless rather than taking occasional potshots.
    // Out of mana it holds fire too (no cast attempt, no cooldown spent).
    // Shielded bots can't attack (the server refuses): hold fire.
    if (attack !== 'fireball' || shieldFacing) return;
    state.lastFiredAt = now;
    this.castAt(roomId, botId, bot, newPosition, nearestTarget!.id, nearestTarget!.player, server);
  }

  // ── Slams ────────────────────────────────────────────────────────────────────

  /** A bot's room has space for another slam in the air. */
  private roomCanLeap(roomId: string, now: number): boolean {
    if (now - (this.roomLastLeapAt.get(roomId) ?? 0) < BOT_ROOM_SLAM_GAP_MS) return false;
    let airborne = 0;
    for (const state of this.botStates.values()) if (state.roomId === roomId && state.slam) airborne++;
    return airborne < BOT_ROOM_MAX_AIRBORNE;
  }

  private readonly clearPath = (from: Vector3, to: Vector3): boolean => {
    const direction = to.clone().sub(from);
    const distance = direction.length();
    return !this.physicsService.isPathOccluded(from, direction.divideScalar(distance), distance);
  };

  private airSpeed(bot: Player): number {
    return BOT_AIR_SPEED * this.potionsService.speedMultiplier(bot.playerId);
  }

  /**
   * The leap a bot could slam with from where it stands, if it is worth
   * working out: the target is close, or far enough below to drop onto.
   */
  private considerLeap(
    bot: Player,
    state: BotState,
    target: { id: string; player: Player; distance: number },
    now: number,
  ): LeapPlan | null {
    const at = target.player.position;
    const close = target.distance <= BOT_STOMP_RANGE;
    const above =
      bot.position.y - at.y >= BOT_DROP_ADVANTAGE &&
      Math.hypot(at.x - bot.position.x, at.z - bot.position.z) <= BOT_DROP_REACH;
    if ((!close && !above) || isAirborne(bot.position, this.world)) return null;
    // The beat on a perch before jumping off it.
    if (state.perch?.readyAt != null && now < state.perch.readyAt) return null;
    return planLeap({
      from: bot.position,
      aim: { x: at.x + state.slamMiss.x, z: at.z + state.slamMiss.z },
      target: at,
      speed: this.airSpeed(bot),
      hangTicks: state.slamHangTicks,
      world: this.world,
      clear: this.clearPath,
    });
  }

  /**
   * Now and then, if this bot likes height, looks for a perch to slam its
   * target from and sets out for it. The search is the costly part: each bot
   * waits a few seconds between tries, and a room makes one per tick.
   */
  private planPerch(
    roomId: string,
    botId: string,
    bot: Player,
    state: BotState,
    target: { id: string; player: Player; distance: number },
    now: number,
  ): void {
    if (now < state.nextPerchAt || state.heightKeenness <= 0 || target.distance > BOT_PERCH_TARGET_RANGE) return;
    if (isAirborne(bot.position, this.world)) return;
    if (now - (this.roomLastSearchAt.get(roomId) ?? 0) < BOT_TICK_MS / 2) return;
    state.nextPerchAt = now + randomBetween(BOT_PERCH_RETHINK_MIN_MS, BOT_PERCH_RETHINK_MAX_MS);
    if (Math.random() >= state.heightKeenness) return;
    this.roomLastSearchAt.set(roomId, now);

    const at = target.player.position;
    const speed = BOT_CLIMB_SPEED * this.potionsService.speedMultiplier(botId);
    const push = (position: Vector3) => this.physicsService.resolveGroundObstacles(position, PLAYER_RADIUS);
    const perch = pickPerch({
      from: bot.position,
      target: at,
      world: this.world,
      route: (point) => walkRoute(bot.position, point, speed, this.world, push),
      leapFrom: (point) => {
        // Not inside a canopy, where a player would be up on the leaves.
        if (!this.clearPath(point.clone().setY(point.y + CANOPY_DEPTH), point)) return null;
        return planLeap({
          from: point,
          aim: { x: at.x, z: at.z },
          target: at,
          speed: this.airSpeed(bot),
          hangTicks: state.slamHangTicks,
          world: this.world,
          clear: this.clearPath,
        });
      },
    });
    if (!perch) return;
    state.perch = {
      point: perch.point,
      targetId: target.id,
      expiresAt: now + BOT_PERCH_TIMEOUT_MS,
      health: bot.health,
      readyAt: null,
    };
  }

  /** Too slow, the target gone or moved on, the bot hurt or without the mana: forget the perch. */
  private givesUpClimb(
    botId: string,
    bot: Player,
    state: BotState,
    target: { id: string; player: Player } | null,
    now: number,
  ): boolean {
    const perch = state.perch!;
    return (
      target?.id !== perch.targetId ||
      now >= perch.expiresAt ||
      Math.hypot(target.player.position.x - perch.point.x, target.player.position.z - perch.point.z) > BOT_DROP_REACH ||
      perch.health - bot.health >= BOT_PERCH_GIVE_UP_DAMAGE ||
      !this.manaService.canSpend(botId, STOMP_MANA_COST, now)
    );
  }

  /**
   * One tick toward the perch (jumping up whatever is in the way), or down to
   * the ground if the climb was given up in mid-air. The velocity is the one
   * that leads to next tick's spot, so clients glide along the same arc.
   */
  private stepClimb(bot: Player, state: BotState, now: number): { position: Vector3; velocity: Vector3 } {
    const goal = state.perch?.point ?? bot.position;
    const speed = BOT_CLIMB_SPEED * this.potionsService.speedMultiplier(bot.playerId);
    const input = { goal, speed, jumpAtWalls: !!state.perch };
    const body = stepAir({ position: bot.position, vy: state.vy }, this.world, { ...input, drift: this.takeDrift(state) });
    const position = this.physicsService.resolveGroundObstacles(body.position, PLAYER_RADIUS);
    position.y = Math.max(position.y, this.world.height(position.x, position.z) + PLAYER_HEIGHT);
    state.vy = body.vy;

    const perch = state.perch;
    if (
      perch &&
      perch.readyAt === null &&
      Math.hypot(goal.x - position.x, goal.z - position.z) <= PERCH_REACHED &&
      !isAirborne(position, this.world)
    ) {
      perch.readyAt = now + randomBetween(BOT_PERCH_SETTLE_MIN_MS, BOT_PERCH_SETTLE_MAX_MS);
    }

    const ahead = stepAir({ position, vy: body.vy }, this.world, input).position;
    return { position, velocity: ahead.sub(position).multiplyScalar(1000 / BOT_TICK_MS) };
  }

  /** A tick of a bot that is off the ground and has nothing better to do than land. */
  private tickAirborne(
    roomId: string,
    botId: string,
    bot: Player,
    state: BotState,
    look: Vector3,
    server: Server,
  ): void {
    const { position, velocity } = this.stepClimb(bot, state, Date.now());
    state.velocity = velocity;
    this.movementService.move(server, roomId, { id: botId, username: bot.username }, position, velocity, look);
  }

  /** Forgets a climb or slam (the bot died). */
  private dropFlight(botId: string): void {
    const state = this.botStates.get(botId);
    if (!state) return;
    state.slam = null;
    state.perch = null;
    state.vy = 0;
    state.knockback.set(0, 0, 0);
  }

  /**
   * One tick of a slam: along the flight, the slam pressed partway up, and the
   * stomp a tick after landing, so that on players' screens (which smooth
   * movement) the bot has landed. False if the slam is stale, which drops it.
   */
  private tickSlam(
    roomId: string,
    botId: string,
    bot: Player,
    state: BotState,
    entities: [string, Player][],
    now: number,
    server: Server,
  ): boolean {
    const slam = state.slam!;
    if (now - slam.startedAt > SLAM_STALE_MS) {
      state.slam = null;
      return false;
    }
    if (slam.leap.phase === 'landed') {
      state.slam = null;
      state.lastFiredAt = state.lastSlamAt = now; // the cooldowns run from the landing
      state.slamMiss = randomMiss(state.slamAimError);
      this.stompService.stomp(roomId, { id: botId, username: bot.username, isBot: true }, server);
      return true;
    }

    const next = advanceLeap(slam.leap, this.world, this.takeDrift(state));
    next.position = this.physicsService.resolveGroundObstacles(next.position, PLAYER_RADIUS);
    next.position.y = Math.max(next.position.y, this.world.height(next.position.x, next.position.z) + PLAYER_HEIGHT);
    const pressed = next.tick === next.pressTick && next.phase !== 'aborted';
    if (pressed) this.reaim(next, state, entities.find(([id]) => id === slam.targetId)?.[1]);
    slam.leap = next;
    if (next.phase === 'aborted') state.slam = null;

    // The velocity that leads to next tick's spot, so clients glide along the arc.
    const velocity = advanceLeap(next, this.world).position.clone().sub(next.position).multiplyScalar(1000 / BOT_TICK_MS);
    const look = new Vector3(next.aim.x - next.position.x, 0, next.aim.z - next.position.z);
    this.movementService.move(
      server,
      roomId,
      { id: botId, username: bot.username },
      next.position,
      velocity,
      look.lengthSq() > 0.01 ? look.normalize() : bot.cameraDirection,
    );
    if (pressed) this.stompService.startSlam(botId); // the server measures the drop from here
    return true;
  }

  /** As the slam is pressed, turns the fall toward where the target is by then, if that way is open. */
  private reaim(leap: Leap, state: BotState, target: Player | undefined): void {
    if (!target || target.isDead) return;
    const aim = { x: target.position.x + state.slamMiss.x, z: target.position.z + state.slamMiss.z };
    const { end, path } = flyOut({ ...leap, aim }, this.world);
    if (end.phase === 'landed' && isInsideMap(end.position.x, end.position.z) && isPathClear(path, this.clearPath)) {
      leap.aim = aim;
    }
  }

  /**
   * Casts a fireball at where `target` will be when it arrives: the target's
   * velocity (estimated from its position history) times the flight time, solved
   * with a couple of fixed-point passes.
   * The per-bot aim error cone still applies.
   */
  private castAt(
    roomId: string,
    botId: string,
    bot: Player,
    from: Vector3,
    targetId: string,
    target: Player,
    server: Server,
  ): void {
    const center = target.position.clone().setY(target.position.y - PLAYER_HITBOX_Y_OFFSET);
    const velocity = this.physicsService.getVelocityEstimate(targetId, BOT_AIM_LEAD_WINDOW_MS) ?? new Vector3();
    velocity.y = 0; // jumps are not predictable from position samples

    const state = this.botStates.get(botId)!;
    const aim = center.clone();
    for (let i = 0; i < 2; i++) {
      // Flight time to the current aim point.
      const flight = from.distanceTo(aim) / FIREBALL_SPEED;
      aim.copy(center).addScaledVector(velocity, flight * state.difficulty.aimLead);
    }

    const launch = { x: 0, y: 0, z: 0 };
    fireballLaunchDirection(from, aim, launch);
    const direction = this.applyAimError(new Vector3(launch.x, launch.y, launch.z), state.aimErrorMaxRad);

    this.fireballService.castFireball(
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
  private tickRecovery(
    roomId: string,
    botId: string,
    bot: Player,
    state: BotState,
    entities: [string, Player][],
    server: Server,
  ): void {
    const now = Date.now();
    const closest = this.findClosestEnemy(botId, bot.position, entities);
    const shielding =
      !state.fightingBack &&
      state.rolls.shield < state.difficulty.shields &&
      !!closest &&
      closest.distance <= (bot.shieldUp ? BOT_FLEE_SAFE_DISTANCE : BOT_DANGER_RADIUS);

    const sprint = !!closest && closest.distance < BOT_FLEE_SAFE_DISTANCE;
    const direction = this.retreatDirection(bot.position, botId, entities, state, now);
    const speed = state.moveSpeed * (sprint ? state.difficulty.fightSpeed : BOT_CALM_SPEED_FACTOR);

    let newPosition = this.moveOnTerrain(bot, state, direction, speed, now);
    const velocity = newPosition.clone().sub(bot.position).setY(0);
    newPosition = this.standAt(bot, this.physicsService.resolveGroundObstacles(newPosition, PLAYER_RADIUS), state);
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
        this.combatService.setShield(roomId, botId, true, server);
      }
    } else {
      cameraDirection = direction.clone();
      if (bot.shieldUp && now >= state.shieldMinUntil) {
        state.nextShieldAt = now;
        this.combatService.setShield(roomId, botId, false, server);
      } else if (bot.shieldUp) {
        cameraDirection = closest
          ? closest.player.position.clone().sub(newPosition).normalize()
          : bot.cameraDirection;
      }
    }

    this.walk(server, roomId, bot, newPosition, velocity, cameraDirection);
  }

  /** A move the bot makes itself, as opposed to falling or being pushed. */
  private walk(server: Server, roomId: string, bot: Player, position: Vector3, velocity: Vector3, look: Vector3): void {
    const moving = position.x !== bot.position.x || position.z !== bot.position.z;
    this.movementService.move(server, roomId, { id: bot.playerId, username: bot.username }, position, velocity, look);
    this.combatService.notePlayerMoved(bot, moving);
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
  private updateShield(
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
  ): Vector3 | null {
    const threat = this.findShieldThreat(botId, position, entities);
    const lowMana = !this.manaService.canSpend(botId, FIREBALL_MANA_COST * BOT_SHIELD_LOW_MANA_SHOTS, now);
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
        this.combatService.setShield(roomId, botId, false, server);
        return null;
      }
      return facingThreat();
    }

    if (!threat || now < state.nextShieldAt) return null;
    const distance = position.distanceTo(threat.position);
    const chance = lowMana ? 1 : distance <= BOT_SHIELD_CLOSE_RADIUS ? chanceClose : BOT_SHIELD_CHANCE_FAR;
    if (Math.random() >= chance * state.difficulty.shields) return null;

    const hold = lowMana
      ? randomBetween(BOT_SHIELD_HOLD_LOW_MANA_MIN_MS, BOT_SHIELD_HOLD_LOW_MANA_MAX_MS)
      : randomBetween(BOT_SHIELD_HOLD_MIN_MS, BOT_SHIELD_HOLD_MAX_MS);
    state.shieldUntil = now + hold;
    state.shieldMinUntil = now + Math.min(hold, BOT_SHIELD_HOLD_MIN_MS);
    this.combatService.setShield(roomId, botId, true, server);
    return facingThreat();
  }

  // ── Fireball knockback ───────────────────────────────────────────────────────

  /**
   * Bots have no client to run the push, so it is played out here: queued
   * impulses (CombatService.queueKnockback) become a horizontal velocity that
   * moves the bot a little each tick while it decays. The walk respects the
   * cliff climb limit and trunks, so a blast never leaves it somewhere it could
   * not have walked (or fallen: off a ledge it drops). Off the ground the push
   * is part of the flight. The vertical part of the impulse is dropped. Returns
   * the bot as it now stands.
   */
  private applyKnockback(roomId: string, botId: string, bot: Player, state: BotState, server: Server): Player {
    const impulse = this.combatService.takeKnockback(botId);
    if (impulse) {
      state.knockback.x += impulse.x;
      state.knockback.z += impulse.z;
    }
    // In the air the push is part of the flight instead (takeDrift).
    if ((state.slam && state.slam.leap.phase !== 'landed') || isAirborne(bot.position, this.world)) return bot;
    const drift = this.takeDrift(state);
    if (!drift) return bot;

    const dt = BOT_TICK_MS / 1000;
    const delta = drift.clone().multiplyScalar(dt);

    let position = this.walkOnTerrain(bot.position, delta).position;
    position = this.standAt(bot, this.physicsService.resolveGroundObstacles(position, PLAYER_RADIUS), state);

    const velocity = delta.clone().divideScalar(dt);
    this.movementService.move(server, roomId, { id: botId, username: bot.username }, position, velocity, bot.cameraDirection);
    return { ...bot, position };
  }

  /**
   * Where a walk (or push) from the bot's spot to `to` leaves it: on the ground
   * there, or, over a ledge, the first tick of the fall (the rest is stepClimb's).
   */
  private standAt(bot: Player, to: Vector3, state: BotState): Vector3 {
    const floor = this.terrainService.getHeight(to.x, to.z) + PLAYER_HEIGHT;
    state.vy = 0;
    if (bot.position.y - floor <= BOT_MAX_STEP_DOWN) return to.setY(floor);
    const speed = (Math.hypot(to.x - bot.position.x, to.z - bot.position.z) * 1000) / BOT_TICK_MS;
    const body = stepAir({ position: bot.position, vy: 0 }, this.world, { goal: to, speed });
    state.vy = body.vy;
    return body.position;
  }

  /** This tick's share of the push left over, decayed for the next; undefined once spent. */
  private takeDrift(state: BotState): Vector3 | undefined {
    if (state.knockback.lengthSq() < 1) {
      state.knockback.set(0, 0, 0);
      return undefined;
    }
    const drift = state.knockback.clone();
    state.knockback.multiplyScalar(BOT_KNOCKBACK_DECAY);
    return drift;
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
      // Walking bots stand on the ground, so their feet are at the ground height here.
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

    speed *= this.speedFactor(bot);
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

  /** What a bot's speed is multiplied by right now: speed potion, raised shield. */
  private speedFactor(bot: Player): number {
    return this.potionsService.speedMultiplier(bot.playerId) * (bot.shieldUp ? BOT_SHIELD_SPEED_FACTOR : 1);
  }

  /**
   * One tick of circling a target within hold distance, turning at irregular
   * times. A cliff, or a ledge it would fall off, turns it round at once.
   */
  private strafe(bot: Player, state: BotState, target: Vector3, now: number): Vector3 {
    const away = bot.position.clone().sub(target).setY(0);
    if (away.lengthSq() < 0.01) away.set(1, 0, 0);
    away.normalize();
    if (now >= state.nextStrafeTurnAt) {
      if (Math.random() < BOT_STRAFE_TURN_CHANCE) state.strafeSide = -state.strafeSide;
      state.nextStrafeTurnAt = now + randomBetween(BOT_STRAFE_MIN_MS, BOT_STRAFE_MAX_MS);
    }

    const speed = state.moveSpeed * state.difficulty.fightSpeed * state.difficulty.strafe * this.speedFactor(bot);
    if (speed < 0.1) return bot.position.clone();
    const ground = this.terrainService.getHeight(bot.position.x, bot.position.z);
    for (let tries = 0; tries < 2; tries++) {
      const step = new Vector3(-away.z, 0, away.x).multiplyScalar(state.strafeSide * speed);
      const { position, moved } = this.walkOnTerrain(bot.position, step);
      const drop = ground - this.terrainService.getHeight(position.x, position.z);
      if (moved >= speed * 0.5 && drop <= BOT_MAX_STEP_DOWN) return position;
      state.strafeSide = -state.strafeSide;
    }
    return bot.position.clone(); // boxed in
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
  // pixel-perfect shots every time. errorMaxRad comes from
  // the arena's difficulty (see skillAt).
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
