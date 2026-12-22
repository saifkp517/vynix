// The tutorial's stand-in for the game server. It takes what lib/arenaEmit sends
// and answers with the events hooks/useArenaSocket listens for, with the same
// payloads and in the same order as server/src/game/combat, so the movement,
// fireballs, effects and HUD of a match run unchanged.
//
// Plain TypeScript: no React, no three.js, an injectable clock, and only
// relative imports of shared/, so the server's jest can play it.
//
// Messages to the client are queued and delivered by the next tick(), as from a
// network: nothing arrives in the middle of the call that caused it.
import {
  DIRECT_HIT_DAMAGE,
  PLAYER_HITBOX_Y_OFFSET,
  knockbackVector,
  shieldBlocks,
  splashDamage,
} from '../../../shared/combat';
import { distancePower } from '../../../shared/distancePower';
import {
  EXPLOSION_RADIUS,
  FIREBALL_COOLDOWN_MS,
  FIREBALL_MAX_LIFE_S,
  FIREBALL_RADIUS,
  FIREBALL_SPEED,
  fireballLaunchDirection,
  fireballPositionAt,
} from '../../../shared/fireball';
import { LEVEL_BLAST_RADIUS, LEVEL_DAMAGE, LEVEL_REGEN, levelForStreak, type StreakLevel } from '../../../shared/levels';
import { FIREBALL_MANA_COST, MANA_MAX, manaAfterRegen, shieldBlockGain } from '../../../shared/mana';
import {
  EFFECT_DURATION_MS,
  HEAL_AMOUNT,
  POISON_DAMAGE,
  POISON_DURATION_MS,
  POISON_TICK_MS,
  POTION_FLOAT_HEIGHT,
  POTION_PICKUP_RADIUS,
  type EffectName,
  type MapPotionType,
  type PotionBox,
  type PotionType,
} from '../../../shared/potions';
import {
  STOMP_COOLDOWN_MS,
  STOMP_LEVEL_RADIUS,
  STOMP_MANA_COST,
  STOMP_RADIUS,
  stompDamage,
  type Role,
} from '../../../shared/roles';
import { killBonuses, pointsFor, stompStyle, type KillStyle, type ScoreReason } from '../../../shared/scoring';
import { terrainHeight } from '../../../shared/terrain';
import { bodyEntry, firstBlocker, type Cover } from './cover';
import { PLAYER_HEIGHT, standing, type Point } from './layout';

/** The local player's id, as the socket's. */
export const PLAYER_ID = 'you';

// Server rules that live beside the services there (players.types, combat.service, fireball/stomp.service).
const PLAYER_BODY_RADIUS = 1;
const MAX_HEALTH = 100;
const REGEN_IDLE_MS = 10_000;
const REGEN_TICK_MS = 100;
const COOLDOWN_SLACK_MS = 60;
const SLAM_MAX_MS = 5000;
const RESPAWN_MS = 3000;
const PICKUP_HEIGHT = 5;

/** A still dummy is whole again this long after the last hit. */
const DUMMY_RESTORE_MS = 3500;
const MOVE_EVERY_MS = 100;
const RADAR_EVERY_MS = 1000;
/** The client plays a death this long before dropping the body. */
const BODY_REMOVE_MS = 2600;
const MANA_REFILL_BELOW = STOMP_MANA_COST;
const MANA_REFILL_AFTER_MS = 2000;

export type DummyScript =
  /** Stands there. */
  | { kind: 'still' }
  /** Stands and shoots straight at the player. */
  | { kind: 'shooter'; everyMs: number; firstMs: number }
  /** Walks about an area and shoots at the ground near the player. */
  | {
      kind: 'roamer';
      everyMs: number;
      firstMs: number;
      /** Units a second. */
      speed: number;
      /** How far from the player's feet it aims. */
      miss: number;
      area: { x0: number; x1: number; z0: number; z1: number };
    };

export interface DummySpec {
  name: string;
  /** Where on the map (see layout.ground). */
  x: number;
  z: number;
  /** Looks only: a dummy never slams. */
  role?: Role;
  health?: number;
  script?: DummyScript;
  /** Comes back this long after dying. */
  respawnMs?: number;
}

export interface Dummy {
  id: string;
  spec: DummySpec;
  position: Point;
  health: number;
  lastHitAt: number;
  nextShotAt: number;
  target: { x: number; z: number };
  poison: { until: number; nextTickAt: number } | null;
  velocity: Point;
}

export interface Box extends PotionBox {
  amount?: number;
}

/** What the lessons hear about: what the player did, and what happened to them. */
export type GameEvent =
  | { type: 'damage'; targetId: string; damage: number; direct: boolean; flight: number; reach: number }
  | { type: 'kill'; targetId: string; direct: boolean }
  | { type: 'stomp'; hits: { id: string; damage: number; distance: number; position: Point }[]; power: number; drop: number }
  | { type: 'block' }
  | { type: 'absorbed' }
  | { type: 'take'; potion: PotionType }
  | { type: 'poisonTick'; targetId: string }
  | { type: 'level'; level: StreakLevel }
  | { type: 'died' }
  | { type: 'respawned' };

interface Ball {
  id: string;
  casterId: string;
  origin: Point;
  v0: Point;
  bornAt: number;
  testedAge: number;
}

export interface PlayerState {
  position: Point;
  velocity: Point;
  /** The camera's direction. */
  facing: Point;
  role: Role;
  health: number;
  mana: number;
  shieldUp: boolean;
  isDead: boolean;
  level: StreakLevel;
  streak: number;
}

export interface SimOptions {
  now?: () => number;
  random?: () => number;
  cover?: Cover;
  username?: string;
  /** Stands the player somewhere, looking along `yaw`. */
  teleport?: (to: Point & { yaw: number }) => void;
  /** The role changed. */
  onRole?: (role: Role) => void;
}

type Handler = (...args: never[]) => void;

/** The fields of the messages in lib/arenaEmit; each event has some of them. */
interface ClientMessage {
  position: Point;
  velocity: Point;
  cameraDirection: Point;
  origin: Point;
  direction: Point;
  clientId: string;
  up: boolean;
  t: number;
}

const add = (a: Point, b: Point, k = 1): Point => ({ x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k });
const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const bodyCenter = (p: Point): Point => ({ x: p.x, y: p.y - PLAYER_HITBOX_Y_OFFSET, z: p.z });
const copy = (p: Point): Point => ({ x: p.x, y: p.y, z: p.z });
const ZERO: Point = { x: 0, y: 0, z: 0 };

export class TutorialSim {
  readonly id = PLAYER_ID;
  readonly connected = true;

  /** The lowest the player's health can go: 0 only where they can die. */
  minHealth = 1;
  /** Fills the player's mana again when it runs out. */
  refillMana = true;

  readonly player: PlayerState;
  dummies: Dummy[] = [];
  boxes: Box[] = [];

  private readonly now: () => number;
  private readonly random: () => number;
  /** What stops a fireball; the page sets it once the forest has loaded. */
  cover: Cover;
  private readonly username: string;
  private readonly options: SimOptions;

  private readonly handlers = new Map<string, Set<Handler>>();
  private readonly listeners = new Set<(e: GameEvent) => void>();
  private outbox: [string, unknown][] = [];
  private happened: GameEvent[] = [];
  private later: { at: number; run: () => void; respawn?: boolean }[] = [];
  private balls: Ball[] = [];
  private nextId = 1;

  private manaAt: number;
  private activityAt = 0;
  private sentMana = MANA_MAX;
  private manaSentAt = 0;
  private lowManaSince = 0;
  private lastHitAt = 0;
  private healAt = 0;
  private regenTick = 0;
  private healing = false;
  private lastCastAt = -Infinity;
  private lastStompAt = -Infinity;
  private slam: { y: number; at: number } | null = null;
  private effects: Partial<Record<MapPotionType, number>> = {};
  private movedAt = 0;
  private radarAt = 0;
  private tickedAt: number;
  /** Dead dummies the client is still showing. */
  private readonly bodies = new Set<string>();

  constructor(options: SimOptions = {}) {
    this.options = options;
    this.now = options.now ?? Date.now;
    this.random = options.random ?? Math.random;
    this.cover = options.cover ?? { trunks: [], domes: [] };
    this.username = options.username || 'You';
    this.manaAt = this.tickedAt = this.now();
    this.player = {
      position: standing(0, 0),
      velocity: copy(ZERO),
      facing: { x: 1, y: 0, z: 0 },
      role: 'wizard',
      health: MAX_HEALTH,
      mana: MANA_MAX,
      shieldUp: false,
      isDead: false,
      level: 1,
      streak: 0,
    };
    this.send('playerJoined', this.selfEntry());
  }

  // ── The socket, as the arena sees it ───────────────────────────────────────

  on(event: string, handler: Handler): this {
    let set = this.handlers.get(event);
    if (!set) this.handlers.set(event, (set = new Set()));
    set.add(handler);
    return this;
  }

  off(event: string, handler: Handler): this {
    this.handlers.get(event)?.delete(handler);
    return this;
  }

  /** A message from the client (lib/arenaEmit). */
  emit(event: string, payload?: unknown): this {
    const data = (payload ?? {}) as ClientMessage;
    switch (event) {
      case 'updatePositionAndCamera':
        if (this.player.isDead) break;
        this.player.position = copy(data.position);
        this.player.velocity = copy(data.velocity);
        this.player.facing = copy(data.cameraDirection);
        break;
      case 'castFireball':
        this.castFireball(data.origin, data.direction, data.clientId);
        break;
      case 'slam':
        this.slam = { y: this.player.position.y, at: this.now() };
        break;
      case 'stomp':
        this.stomp();
        break;
      case 'setShield':
        this.setShield(data.up === true);
        break;
      case 'ping-check':
        this.send('pong-check', data.t);
        break;
      case 'requestPotions':
        this.send('potionsSnapshot', { spots: this.boxes.map((b) => ({ ...b })), effects: [] });
        this.send('manaChanged', { mana: Math.floor(this.player.mana) });
        break;
    }
    return this;
  }

  disconnect(): this {
    return this;
  }

  /** What happened in the game, for the lessons. */
  onGame(listener: (e: GameEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ── Time ───────────────────────────────────────────────────────────────────

  /** Advances everything to now and delivers what there is to tell. */
  tick(): void {
    const now = this.now();
    const dt = Math.min(0.25, Math.max(0, (now - this.tickedAt) / 1000));
    this.tickedAt = now;

    const due = this.later.filter((t) => t.at <= now);
    this.later = this.later.filter((t) => t.at > now);
    for (const t of due) t.run();

    this.stepBalls(now);
    this.stepDummies(now, dt);
    this.stepHealth(now);
    this.stepMana(now);
    this.pickUp();
    this.broadcast(now);
    this.flush();
  }

  private flush(): void {
    const messages = this.outbox;
    this.outbox = [];
    for (const [event, payload] of messages) {
      for (const handler of [...(this.handlers.get(event) ?? [])]) (handler as (p: unknown) => void)(payload);
    }
    const events = this.happened;
    this.happened = [];
    for (const e of events) for (const listener of [...this.listeners]) listener(e);
  }

  private send(event: string, payload: unknown): void {
    this.outbox.push([event, payload]);
  }

  /** Runs `run` after `ms`, unless the field is reset first. */
  after(ms: number, run: () => void, respawn = false): void {
    this.later.push({ at: this.now() + ms, run, respawn });
  }

  // ── Setting a lesson up ────────────────────────────────────────────────────

  /** Clears the field and gives the player a fresh start. */
  reset({ role, health = MAX_HEALTH, mana = MANA_MAX }: { role: Role; health?: number; mana?: number }): void {
    this.happened = []; // the last lesson's
    this.clearDummies();
    this.clearBoxes();
    this.later = [];
    this.minHealth = 1;
    this.refillMana = true;
    this.slam = null;
    this.lastCastAt = this.lastStompAt = -Infinity;
    for (const effect of Object.keys(this.effects)) this.send('playerEffect', { id: PLAYER_ID, effect, durationMs: 0 });
    this.effects = {};
    this.setStreak(0);
    this.setRole(role);
    if (this.player.isDead) this.standUp(this.player.position);
    this.setHealth(health);
    this.player.mana = mana;
    this.manaAt = this.now();
    this.sendMana();
  }

  setRole(role: Role): void {
    this.options.onRole?.(role);
    if (this.player.role === role) return;
    this.player.role = role;
    // The roster's entry is replaced, so the scoreboard shows the new role.
    this.send('playerDisconnected', PLAYER_ID);
    this.send('playerJoined', this.selfEntry());
  }

  setHealth(health: number): void {
    this.player.health = health;
    this.lastHitAt = this.now();
    this.send('healthRegen', { id: PLAYER_ID, health });
    this.send('playerHealthChanged', { id: PLAYER_ID, health });
  }

  /** Stands the player somewhere. */
  place(to: Point, yaw: number): void {
    this.player.position = copy(to);
    this.player.velocity = copy(ZERO);
    this.slam = null;
    this.options.teleport?.({ ...to, yaw });
  }

  spawnDummy(spec: DummySpec): Dummy {
    const now = this.now();
    const script = spec.script;
    const dummy: Dummy = {
      id: `dummy${this.nextId++}`,
      spec,
      position: { x: spec.x, y: terrainHeight(spec.x, spec.z) + PLAYER_HEIGHT, z: spec.z },
      health: spec.health ?? MAX_HEALTH,
      lastHitAt: 0,
      nextShotAt: script && script.kind !== 'still' ? now + script.firstMs : Infinity,
      target: { x: spec.x, z: spec.z },
      poison: null,
      velocity: copy(ZERO),
    };
    this.dummies.push(dummy);
    this.send('playerJoined', {
      ...this.movement(dummy),
      username: spec.name,
      role: spec.role ?? 'wizard',
      health: dummy.health,
      kills: 0,
      deaths: 0,
      isDead: false,
      room: 'tutorial',
    });
    this.send('playerMoved', this.movement(dummy));
    return dummy;
  }

  clearDummies(): void {
    this.later = this.later.filter((t) => !t.respawn); // none comes back
    for (const d of this.dummies) this.send('playerDisconnected', d.id);
    this.dummies = [];
    for (const ball of this.balls) {
      this.send('fireballExploded', { id: ball.id, point: this.ballAt(ball, ball.testedAge), hits: [], fizzled: true });
    }
    this.balls = [];
    // Bodies still waiting to be removed go now.
    for (const id of this.bodies) this.send('playerDisconnected', id);
    this.bodies.clear();
  }

  spawnBox(type: PotionType, x: number, z: number): Box {
    const box: Box = { id: `box${this.nextId++}`, type, x, y: terrainHeight(x, z) + POTION_FLOAT_HEIGHT, z };
    this.boxes.push(box);
    this.send('potionsAdded', { spots: [{ ...box }] });
    return box;
  }

  clearBoxes(): void {
    if (this.boxes.length) this.send('potionsRemoved', { spotIds: this.boxes.map((b) => b.id) });
    this.boxes = [];
  }

  hasEffect(effect: MapPotionType): boolean {
    return (this.effects[effect] ?? 0) > this.now();
  }

  // ── The player ─────────────────────────────────────────────────────────────

  private selfEntry() {
    const p = this.player;
    return {
      id: PLAYER_ID,
      username: this.username,
      role: p.role,
      health: p.health,
      position: copy(p.position),
      velocity: copy(ZERO),
      cameraDirection: copy(p.facing),
      kills: 0,
      deaths: 0,
      isDead: false,
      room: 'tutorial',
    };
  }

  private setShield(up: boolean): void {
    if ((up && this.player.isDead) || this.player.shieldUp === up) return;
    this.player.shieldUp = up;
    this.send('shieldChanged', { id: PLAYER_ID, up });
  }

  private sendMana(): void {
    this.sentMana = Math.floor(this.player.mana);
    this.manaSentAt = this.now();
    this.send('manaChanged', { mana: this.sentMana });
  }

  private refreshMana(now: number): void {
    this.player.mana = manaAfterRegen(this.player.mana, this.manaAt, now, this.activityAt);
    this.manaAt = now;
  }

  private spendMana(amount: number): boolean {
    const now = this.now();
    this.refreshMana(now);
    if (this.player.mana < amount) {
      this.sendMana(); // the client guessed wrong: catch it up
      return false;
    }
    this.player.mana -= amount;
    this.activityAt = now;
    this.sendMana();
    return true;
  }

  private stepMana(now: number): void {
    this.refreshMana(now);
    if (this.refillMana && this.player.mana < MANA_REFILL_BELOW) {
      this.lowManaSince ||= now;
      if (now - this.lowManaSince >= MANA_REFILL_AFTER_MS) this.player.mana = MANA_MAX;
    } else {
      this.lowManaSince = 0;
    }
    if (Math.floor(this.player.mana) !== this.sentMana && now - this.manaSentAt >= 250) this.sendMana();
  }

  private stepHealth(now: number): void {
    const p = this.player;
    const regen = LEVEL_REGEN[p.level];
    const due = !p.isDead && p.health < MAX_HEALTH && now - this.lastHitAt >= REGEN_IDLE_MS / regen;
    if (due && now - this.healAt >= REGEN_TICK_MS) {
      this.healAt = now;
      const amount = Math.floor(regen + (++this.regenTick % 2 === 0 ? 0.5 : 0));
      p.health = Math.min(MAX_HEALTH, p.health + amount);
      this.send('healthRegen', { id: PLAYER_ID, health: p.health });
      this.send('playerHealthChanged', { id: PLAYER_ID, health: p.health });
    }
    const healing = due && p.health < MAX_HEALTH;
    if (healing !== this.healing) {
      this.healing = healing;
      this.send('playerRegen', { id: PLAYER_ID, on: healing });
    }
  }

  private setStreak(streak: number): void {
    const p = this.player;
    p.streak = streak;
    const level = levelForStreak(streak);
    if (level === p.level) return;
    p.level = level;
    this.send('playerLevel', { id: PLAYER_ID, level, username: this.username });
    this.happened.push({ type: 'level', level });
  }

  /** A blast from `killer` hurts the player. */
  private hurt(damage: number, center: Point, killer: Dummy): void {
    const p = this.player;
    p.health = Math.max(this.minHealth, p.health - damage);
    this.lastHitAt = this.activityAt = this.now();
    this.send('hit', { rayOrigin: center, health: p.health });
    this.send('playerHitReaction', { targetId: PLAYER_ID });
    this.send('playerHealthChanged', { id: PLAYER_ID, health: p.health });
    if (p.health <= 0) this.die(killer);
  }

  private die(killer: Dummy): void {
    const p = this.player;
    p.isDead = true;
    p.shieldUp = false;
    this.slam = null;
    this.send('youDied', { message: 'You are dead!' });
    this.send('playerDead', {
      killerSocketId: killer.id,
      victimSocketId: PLAYER_ID,
      killerName: killer.spec.name,
      victimName: this.username,
      bonuses: [],
      assisters: [],
    });
    this.setStreak(0);
    this.happened.push({ type: 'died' });
    this.after(RESPAWN_MS, () => {
      this.standUp(standing(0, 0));
      this.happened.push({ type: 'respawned' });
    });
  }

  private standUp(at: Point): void {
    const p = this.player;
    p.isDead = false;
    p.health = MAX_HEALTH;
    p.mana = MANA_MAX;
    this.manaAt = this.now();
    this.sendMana();
    this.send('playerRespawned', { id: PLAYER_ID, position: copy(at), health: MAX_HEALTH });
    p.position = copy(at);
  }

  // ── Attacks ────────────────────────────────────────────────────────────────

  private castFireball(origin: Point, direction: Point, clientId: string): void {
    const p = this.player;
    const now = this.now();
    if (p.isDead || p.shieldUp || p.role === 'stomper') return;
    if (now - this.lastCastAt < FIREBALL_COOLDOWN_MS - COOLDOWN_SLACK_MS) return;
    const length = Math.hypot(direction.x, direction.y, direction.z);
    if (length < 1e-4 || !this.spendMana(FIREBALL_MANA_COST)) return;
    this.lastCastAt = now;
    const v0 = add(ZERO, direction, FIREBALL_SPEED / length);
    this.launch(PLAYER_ID, copy(origin), v0, typeof clientId === 'string' ? clientId : null);
  }

  private launch(casterId: string, origin: Point, v0: Point, clientId: string | null): void {
    const id = `fb${this.nextId++}`;
    const now = this.now();
    this.balls.push({ id, casterId, origin, v0, bornAt: now, testedAge: 0 });
    this.send('fireballSpawned', { id, clientId, casterId, origin: copy(origin), velocity: copy(v0), age: 0, t: now });
  }

  private ballAt(ball: Ball, age: number): Point {
    return fireballPositionAt(ball.origin, ball.v0, age, copy(ZERO));
  }

  private stepBalls(now: number): void {
    for (const ball of [...this.balls]) {
      if (!this.balls.includes(ball)) continue; // cleared by what an earlier one did
      const age = Math.min(FIREBALL_MAX_LIFE_S, (now - ball.bornAt) / 1000);
      const from = this.ballAt(ball, ball.testedAge);
      const to = this.ballAt(ball, age);
      ball.testedAge = age;
      const length = distance(from, to);
      if (length > 1e-6) {
        const d = add(ZERO, add(to, from, -1), 1 / length);
        let hit = firstBlocker(this.cover, from, d, length);
        let direct: Dummy | typeof PLAYER_ID | null = null;
        const targets = ball.casterId === PLAYER_ID ? this.dummies : this.player.isDead ? [] : [PLAYER_ID as typeof PLAYER_ID];
        for (const target of targets) {
          const at = target === PLAYER_ID ? this.player.position : target.position;
          const entry = bodyEntry(from, d, bodyCenter(at), PLAYER_BODY_RADIUS + FIREBALL_RADIUS, PLAYER_BODY_RADIUS + FIREBALL_RADIUS);
          if (entry <= length && entry < hit) {
            hit = entry;
            direct = target;
          }
        }
        if (hit <= length) {
          this.balls.splice(this.balls.indexOf(ball), 1);
          const center = add(from, d, Math.max(0, hit - 0.1));
          if (ball.casterId === PLAYER_ID) this.burst(ball, center, direct as Dummy | null);
          else this.enemyBurst(ball, center, direct === PLAYER_ID);
          continue;
        }
      }
      if (age >= FIREBALL_MAX_LIFE_S) {
        this.balls.splice(this.balls.indexOf(ball), 1);
        this.send('fireballExploded', { id: ball.id, point: to, hits: [], fizzled: true });
      }
    }
  }

  /** The player's fireball goes off (CombatService.resolveExplosion, as far as the dummies need it). */
  private burst(ball: Ball, center: Point, direct: Dummy | null): void {
    const p = this.player;
    const flight = distance(ball.origin, center);
    const reach = distancePower(flight);
    const radiusScale = LEVEL_BLAST_RADIUS[p.level] * reach;
    const damageScale = LEVEL_DAMAGE[p.level];
    const radius = EXPLOSION_RADIUS * radiusScale;

    // Itself: no damage, but the push.
    const self = bodyCenter(p.position);
    if (!p.isDead && distance(center, self) <= radius) {
      this.send('knockback', { impulse: knockbackVector(center, self, EXPLOSION_RADIUS, radiusScale) });
    }

    const hits: { id: string; damage: number }[] = [];
    for (const dummy of [...this.dummies]) {
      const target = bodyCenter(dummy.position);
      const away = distance(center, target);
      if (away > radius) continue;
      const isDirect = dummy === direct;
      if (!isDirect && away > 1e-4) {
        const d = add(ZERO, add(target, center, -1), 1 / away);
        if (firstBlocker(this.cover, center, d, away) !== Infinity) continue;
      }
      const base = isDirect ? DIRECT_HIT_DAMAGE : splashDamage(away / radiusScale, EXPLOSION_RADIUS);
      const damage = Math.round(base * damageScale);
      hits.push({ id: dummy.id, damage });
      this.happened.push({ type: 'damage', targetId: dummy.id, damage, direct: isDirect, flight, reach });
      this.damageDummy(dummy, damage, isDirect, isDirect ? 'directHit' : null);
    }
    this.send('fireballExploded', { id: ball.id, point: center, hits, reach, blocked: false });
  }

  /** A dummy's fireball goes off: the shield, invincibility and the health floor apply. */
  private enemyBurst(ball: Ball, center: Point, direct: boolean): void {
    const p = this.player;
    const caster = this.dummies.find((d) => d.id === ball.casterId);
    const reach = distancePower(distance(ball.origin, center));
    const radiusScale = LEVEL_BLAST_RADIUS[1] * reach;
    const self = bodyCenter(p.position);
    const away = distance(center, self);
    const hits: { id: string; damage: number }[] = [];
    let blocked = false;

    let inBlast = !!caster && !p.isDead && away <= EXPLOSION_RADIUS * radiusScale;
    if (inBlast && !direct && away > 1e-4) {
      inBlast = firstBlocker(this.cover, center, add(ZERO, add(self, center, -1), 1 / away), away) === Infinity;
    }
    if (inBlast && caster) {
      const damage = Math.round(direct ? DIRECT_HIT_DAMAGE : splashDamage(away / radiusScale, EXPLOSION_RADIUS));
      if (p.shieldUp && shieldBlocks(p.position, p.facing, center)) {
        blocked = true;
        this.send('hitBlocked', { rayOrigin: center });
        this.send('shieldHit', { id: PLAYER_ID, by: caster.id });
        this.refreshMana(this.now());
        this.activityAt = this.now();
        p.mana = Math.min(MANA_MAX, p.mana + shieldBlockGain(damage));
        this.sendMana();
        this.happened.push({ type: 'block' });
      } else {
        this.send('knockback', { impulse: knockbackVector(center, self, EXPLOSION_RADIUS, radiusScale) });
        if (this.hasEffect('invincible')) {
          this.happened.push({ type: 'absorbed' });
        } else {
          hits.push({ id: PLAYER_ID, damage });
          this.hurt(damage, center, caster);
        }
      }
    }
    this.send('fireballExploded', { id: ball.id, point: center, hits, reach, blocked });
  }

  private stomp(): void {
    const slam = this.slam;
    this.slam = null; // each start counts for one landing
    const p = this.player;
    const now = this.now();
    if (p.role !== 'stomper' || p.isDead || p.shieldUp) return;
    if (now - this.lastStompAt < STOMP_COOLDOWN_MS - COOLDOWN_SLACK_MS) return;
    if (!this.spendMana(STOMP_MANA_COST)) return;
    this.lastStompAt = now;

    const level = p.level;
    const radius = STOMP_RADIUS * STOMP_LEVEL_RADIUS[level];
    const { x, y, z } = p.position;
    const drop = slam && now - slam.at <= SLAM_MAX_MS ? Math.max(0, slam.y - y) : 0;
    const power = distancePower(drop);
    this.send('stomped', { id: PLAYER_ID, point: { x, y: y - PLAYER_HEIGHT, z }, radius, power });

    const center = bodyCenter(p.position);
    const hits: (GameEvent & { type: 'stomp' })['hits'] = [];
    for (const dummy of [...this.dummies]) {
      const away = distance(center, bodyCenter(dummy.position));
      if (away > radius) continue;
      const damage = Math.round(stompDamage(away / radius, level) * power);
      hits.push({ id: dummy.id, damage, distance: away, position: copy(dummy.position) });
      this.damageDummy(dummy, damage, false, stompStyle(drop));
    }
    this.happened.push({ type: 'stomp', hits, power, drop });
  }

  // ── Dummies ────────────────────────────────────────────────────────────────

  private damageDummy(dummy: Dummy, damage: number, direct: boolean, style: KillStyle | null): void {
    const now = this.now();
    dummy.health = Math.max(0, dummy.health - damage);
    dummy.lastHitAt = now;
    this.send('playerHitReaction', { targetId: dummy.id });
    this.send('playerHealthChanged', { id: dummy.id, health: dummy.health });
    if (dummy.health > 0 && this.hasEffect('poison')) {
      dummy.poison = { until: now + POISON_DURATION_MS, nextTickAt: dummy.poison?.nextTickAt ?? now + POISON_TICK_MS };
      this.send('playerEffect', { id: dummy.id, effect: 'poisoned' satisfies EffectName, durationMs: POISON_DURATION_MS });
    }
    const killed = dummy.health <= 0;
    if (killed) this.killDummy(dummy, direct, style);
    this.send('youHit', { targetId: dummy.id, damage, killed });
  }

  private killDummy(dummy: Dummy, direct: boolean, style: KillStyle | null): void {
    this.dummies.splice(this.dummies.indexOf(dummy), 1);
    const bonuses = killBonuses({ king: false, victimLevel: 1, style });
    const points = pointsFor(bonuses);
    this.send('playerDead', {
      killerSocketId: PLAYER_ID,
      victimSocketId: dummy.id,
      killerName: this.username,
      victimName: dummy.spec.name,
      bonuses,
      assisters: [],
    });
    this.send('scored', { reasons: ['kill', ...bonuses] satisfies ScoreReason[], points });
    if (dummy.poison) this.send('playerEffect', { id: dummy.id, effect: 'poisoned', durationMs: 0 });
    this.happened.push({ type: 'kill', targetId: dummy.id, direct });
    this.setStreak(this.player.streak + 1);

    this.bodies.add(dummy.id);
    this.after(BODY_REMOVE_MS, () => {
      if (this.bodies.delete(dummy.id)) this.send('playerDisconnected', dummy.id);
    });
    // A new id: the client remembers this one as dead.
    if (dummy.spec.respawnMs !== undefined) this.after(dummy.spec.respawnMs, () => this.spawnDummy(dummy.spec), true);
  }

  private stepDummies(now: number, dt: number): void {
    for (const dummy of [...this.dummies]) {
      if (!this.dummies.includes(dummy)) continue;
      this.stepPoison(dummy, now);
      const script = dummy.spec.script;

      // Whole again once left alone: a match's regen for the opponent, quicker for targets.
      const full = dummy.spec.health ?? MAX_HEALTH;
      const restoreAfter = script?.kind === 'roamer' ? REGEN_IDLE_MS : DUMMY_RESTORE_MS;
      if (dummy.health > 0 && dummy.health < full && !dummy.poison && dummy.lastHitAt && now - dummy.lastHitAt >= restoreAfter) {
        dummy.health = full;
        this.send('playerHealthChanged', { id: dummy.id, health: full });
      }

      if (!script || script.kind === 'still') continue;
      if (script.kind === 'roamer') this.roam(dummy, script, dt);
      if (now >= dummy.nextShotAt && !this.player.isDead) {
        dummy.nextShotAt = now + script.everyMs;
        const origin = add(dummy.position, { x: 0, y: 0.5, z: 0 });
        const target = bodyCenter(this.player.position);
        if (script.kind === 'roamer') {
          const angle = this.random() * Math.PI * 2;
          target.x += Math.cos(angle) * script.miss;
          target.z += Math.sin(angle) * script.miss;
          target.y = terrainHeight(target.x, target.z) + 0.2;
        }
        const d = fireballLaunchDirection(origin, target, copy(ZERO)) as Point;
        this.launch(dummy.id, origin, add(ZERO, d, FIREBALL_SPEED), null);
      }
    }
  }

  private roam(dummy: Dummy, script: DummyScript & { kind: 'roamer' }, dt: number): void {
    const { area, speed } = script;
    let dx = dummy.target.x - dummy.position.x;
    let dz = dummy.target.z - dummy.position.z;
    let left = Math.hypot(dx, dz);
    if (left < 1) {
      dummy.target = {
        x: area.x0 + this.random() * (area.x1 - area.x0),
        z: area.z0 + this.random() * (area.z1 - area.z0),
      };
      dx = dummy.target.x - dummy.position.x;
      dz = dummy.target.z - dummy.position.z;
      left = Math.hypot(dx, dz) || 1;
    }
    const step = Math.min(left, speed * dt);
    dummy.velocity = { x: (dx / left) * speed, y: 0, z: (dz / left) * speed };
    dummy.position.x += (dx / left) * step;
    dummy.position.z += (dz / left) * step;
    dummy.position.y = terrainHeight(dummy.position.x, dummy.position.z) + PLAYER_HEIGHT;
  }

  private stepPoison(dummy: Dummy, now: number): void {
    const poison = dummy.poison;
    if (!poison || now < poison.nextTickAt) return;
    const due = poison.nextTickAt <= poison.until;
    poison.nextTickAt += POISON_TICK_MS;
    if (poison.nextTickAt > poison.until) dummy.poison = null;
    if (!due) return;
    dummy.health = Math.max(0, dummy.health - POISON_DAMAGE);
    dummy.lastHitAt = now;
    this.send('poisonTick', { id: dummy.id, damage: POISON_DAMAGE });
    this.send('playerHealthChanged', { id: dummy.id, health: dummy.health });
    this.happened.push({ type: 'poisonTick', targetId: dummy.id });
    if (dummy.health <= 0) this.killDummy(dummy, false, null);
  }

  /** A dummy as 'playerMoved' has it: standing or walking, looking at the player. */
  private movement(dummy: Dummy) {
    const facing = fireballLaunchDirection(dummy.position, this.player.position, copy(ZERO)) as Point;
    return {
      id: dummy.id,
      position: copy(dummy.position),
      velocity: copy(dummy.velocity),
      cameraDirection: facing,
    };
  }

  private broadcast(now: number): void {
    if (now - this.movedAt >= MOVE_EVERY_MS) {
      this.movedAt = now;
      for (const d of this.dummies) this.send('playerMoved', this.movement(d));
    }
    if (now - this.radarAt >= RADAR_EVERY_MS) {
      this.radarAt = now;
      this.send('radar', this.dummies.map((d) => [d.id, d.position.x, d.position.z]));
    }
  }

  // ── Potions ────────────────────────────────────────────────────────────────

  private pickUp(): void {
    const p = this.player;
    if (p.isDead) return;
    const here = bodyCenter(p.position);
    for (const box of [...this.boxes]) {
      if (Math.hypot(here.x - box.x, here.z - box.z) > POTION_PICKUP_RADIUS) continue;
      if (Math.abs(here.y - box.y) > PICKUP_HEIGHT) continue;
      this.boxes.splice(this.boxes.indexOf(box), 1);
      this.send('potionTaken', { spotId: box.id, playerId: PLAYER_ID, type: box.type });
      if (box.type === 'heal') {
        p.health += box.amount ?? HEAL_AMOUNT; // no limit: health stacks
        this.send('healthRegen', { id: PLAYER_ID, health: p.health });
        this.send('playerHealthChanged', { id: PLAYER_ID, health: p.health });
      } else {
        const durationMs = EFFECT_DURATION_MS[box.type];
        this.effects[box.type] = this.now() + durationMs;
        this.send('playerEffect', { id: PLAYER_ID, effect: box.type, durationMs });
      }
      this.happened.push({ type: 'take', potion: box.type });
    }
  }
}
