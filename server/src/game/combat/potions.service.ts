// Potions (rules and numbers in shared/potions.ts): the boxes in each room,
// who takes them and everyone's timed effects. Health boxes drop where a player
// dies, and a stomper's stack of extra health spills as more; speed, poison and invincibility boxes are placed at random
// walkable spots and replaced elsewhere some time after they are taken.
// Anyone alive who comes near a box takes it, bots included.
//
// Who is poisoned is kept here, but the damage and the kills are CombatService's
// (it depends on this service, never the other way around).
//
// Everything lives in memory, like streak levels: a restart clears it.
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Server } from 'socket.io';
import { Vector3 } from 'three';

import { PlayersService } from '../players/players.service';
import { PhysicsService } from '../physics/physics.service';
import { RedisService } from '../redis/redis.service';
import { PLAYER_HITBOX_Y_OFFSET, type Player, type ShooterIdentity } from '../players/players.types';
import { terrainHeight } from '../../../../shared/terrain';
import type { StreakLevel } from '../../../../shared/levels';
import {
  DROPS_PER_DEATH,
  DROP_LIFETIME_MS,
  DROP_SCATTER_MAX,
  DROP_SCATTER_MIN,
  EFFECT_DURATION_MS,
  EFFECT_NAMES,
  HEAL_AMOUNT,
  MAP_POTION_COUNT,
  MAP_POTION_FIRST_SPAWN_MS,
  MAP_POTION_RESPAWN_MS,
  POISON_DURATION_MS,
  POISON_TICK_MS,
  POTION_FLOAT_HEIGHT,
  POTION_PICKUP_RADIUS,
  SPILL_SCATTER_MAX,
  SPILL_SCATTER_MIN,
  SPEED_MULTIPLIER,
  spillAmounts,
  type EffectName,
  type MapPotionType,
  type PotionBox,
  type PotionType,
} from '../../../../shared/potions';

const PICKUP_TICK_MS = 150;
/** Map boxes are kept at least this far apart where possible. */
const SPOT_MIN_SPACING = 45;
const MAX_HEALTH = 100;
/** What a stomper's healing is capped at: more than anyone can collect, as the Redis script needs a number. */
const NO_CAP = 1e9;
/** A box must be this close in height to the player passing it. */
const PICKUP_HEIGHT = 5;
/** How far a dropped box is kept from a tree trunk. */
const BOX_RADIUS = 0.8;
/** A position older or farther than this isn't joined to the current one (respawn, stall). */
const SWEEP_MAX_AGE_MS = 500;
const SWEEP_MAX_DISTANCE = 30;

interface Box extends PotionBox {
  /** Dropped boxes vanish at this time; map boxes stay until taken. */
  expiresAt?: number;
}

interface Room {
  boxes: Map<string, Box>;
  timers: Set<NodeJS.Timeout>;
  /** Where each player was on the last pickup tick, to check the path in between. */
  seen: Map<string, { x: number; y: number; z: number; at: number }>;
}

interface Effects {
  roomId: string;
  /** When each potion effect ends. */
  until: Partial<Record<MapPotionType, number>>;
}

/** The highest health a stomper reached in this life, and which life it is. */
interface Stack {
  roomId: string;
  peak: number;
  /** Counts deaths: a pickup that began in an earlier life must not leave its peak in this one. */
  life: number;
}

export interface Poisoning {
  roomId: string;
  /** Who poisoned them last: a kill by the poison is theirs. */
  by: ShooterIdentity;
  until: number;
  nextTickAt: number;
}

type Point = { x: number; y: number; z: number };

/** Whether something moving straight from `a` to `b` came within pickup range of `box`. */
export function passesBox(a: Point, b: Point, box: Point): boolean {
  // The part of the path (t in 0..1) inside the circle on the ground...
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const fx = a.x - box.x;
  const fz = a.z - box.z;
  const A = dx * dx + dz * dz;
  const B = 2 * (fx * dx + fz * dz);
  const C = fx * fx + fz * fz - POTION_PICKUP_RADIUS * POTION_PICKUP_RADIUS;
  let from = 0;
  let to = 1;
  if (A < 1e-9) {
    if (C > 0) return false;
  } else {
    const disc = B * B - 4 * A * C;
    if (disc < 0) return false;
    from = Math.max(0, (-B - Math.sqrt(disc)) / (2 * A));
    to = Math.min(1, (-B + Math.sqrt(disc)) / (2 * A));
    if (from > to) return false;
  }
  // ...must also be at the box's height somewhere along it.
  const y1 = a.y + (b.y - a.y) * from;
  const y2 = a.y + (b.y - a.y) * to;
  return Math.min(y1, y2) <= box.y + PICKUP_HEIGHT && Math.max(y1, y2) >= box.y - PICKUP_HEIGHT;
}

@Injectable()
export class PotionsService implements OnModuleDestroy {
  private readonly rooms = new Map<string, Room>();
  private readonly intervals = new Map<string, NodeJS.Timeout>();
  private readonly effects = new Map<string, Effects>();
  private readonly poisoned = new Map<string, Poisoning>();
  private readonly stacks = new Map<string, Stack>();
  private boxCount = 0;

  constructor(
    private readonly playersService: PlayersService,
    private readonly physicsService: PhysicsService,
    private readonly redisService: RedisService,
  ) {}

  onModuleDestroy() {
    for (const roomId of [...this.rooms.keys()]) this.stopRoom(roomId);
  }

  // ── Room lifecycle ─────────────────────────────────────────────────────────

  startRoom(roomId: string, server: Server): void {
    if (this.intervals.has(roomId)) return;
    const room: Room = { boxes: new Map(), timers: new Set(), seen: new Map() };
    this.rooms.set(roomId, room);
    for (const type of Object.keys(MAP_POTION_COUNT) as MapPotionType[]) {
      const delay = MAP_POTION_FIRST_SPAWN_MS[type];
      for (let i = 0; i < MAP_POTION_COUNT[type]; i++) {
        if (delay) this.spawnLater(roomId, type, delay, server);
        else this.placeMapBox(room, type);
      }
    }
    server.to(roomId).emit('potionsState', { spots: this.boxesIn(roomId) });
    const interval = setInterval(() => {
      this.tick(roomId, server).catch((err) => console.error(`[Potions] tick(${roomId}) threw:`, err));
    }, PICKUP_TICK_MS);
    this.intervals.set(roomId, interval);
  }

  stopRoom(roomId: string): void {
    const interval = this.intervals.get(roomId);
    if (interval) clearInterval(interval);
    this.intervals.delete(roomId);
    for (const timer of this.rooms.get(roomId)?.timers ?? []) clearTimeout(timer);
    this.rooms.delete(roomId);
    // Room numbers are reused and bots are never forgotten one by one.
    for (const [id, e] of this.effects) if (e.roomId === roomId) this.effects.delete(id);
    for (const [id, p] of this.poisoned) if (p.roomId === roomId) this.poisoned.delete(id);
    for (const [id, s] of this.stacks) if (s.roomId === roomId) this.stacks.delete(id);
  }

  /** The boxes on the ground in a room. */
  boxesIn(roomId: string): PotionBox[] {
    return [...(this.rooms.get(roomId)?.boxes.values() ?? [])].map(({ id, type, x, y, z, amount }) =>
      amount === undefined ? { id, type, x, y, z } : { id, type, x, y, z, amount },
    );
  }

  /** What a joining player needs: the boxes, and everyone's active effects. */
  snapshotFor(roomId: string, playerIds: string[]) {
    const now = Date.now();
    const effects: { id: string; effect: EffectName; durationMs: number }[] = [];
    for (const id of playerIds) {
      for (const effect of EFFECT_NAMES) {
        const until = effect === 'poisoned' ? this.poisoned.get(id)?.until : this.effects.get(id)?.until[effect];
        if (until && until > now) effects.push({ id, effect, durationMs: until - now });
      }
    }
    return { spots: this.boxesIn(roomId), effects };
  }

  /** Someone left: their effects go, and so does any poison on them or dealt by them. */
  forgetPlayer(id: string, server?: Server): void {
    this.effects.delete(id);
    this.poisoned.delete(id);
    this.stacks.delete(id);
    for (const room of this.rooms.values()) room.seen.delete(id);
    for (const [victim, p] of this.poisoned) {
      if (p.by.id !== id) continue;
      this.poisoned.delete(victim);
      server?.to(p.roomId).emit('playerEffect', { id: victim, effect: 'poisoned', durationMs: 0 });
    }
  }

  // ── Effects ────────────────────────────────────────────────────────────────

  private has(id: string, effect: MapPotionType, now = Date.now()): boolean {
    return (this.effects.get(id)?.until[effect] ?? 0) > now;
  }

  /** Movement speed multiplier from active effects (bots use it; clients apply their own). */
  speedMultiplier(id: string): number {
    return this.has(id, 'speed') ? SPEED_MULTIPLIER : 1;
  }

  isInvincible(id: string): boolean {
    return this.has(id, 'invincible');
  }

  /** A damaging hit by `by` landed on `victimId`: poisons them if `by` has the poison potion. */
  poisonOnHit(roomId: string, victimId: string, by: ShooterIdentity, server: Server): void {
    if (victimId === by.id || !this.has(by.id, 'poison') || this.isInvincible(victimId)) return;
    const now = Date.now();
    const current = this.poisoned.get(victimId);
    this.poisoned.set(victimId, {
      roomId,
      by: { id: by.id, username: by.username, isBot: by.isBot, team: by.team },
      until: now + POISON_DURATION_MS,
      // A new hit restarts the time, not the beat: fast hits can't hold the damage back.
      nextTickAt: current?.nextTickAt ?? now + POISON_TICK_MS,
    });
    server.to(roomId).emit('playerEffect', { id: victimId, effect: 'poisoned', durationMs: POISON_DURATION_MS });
  }

  /**
   * The poison damage due now in a room. Each is returned once; the caller
   * applies it.
   */
  takeDuePoison(roomId: string, now = Date.now()): { victimId: string; poison: Poisoning }[] {
    const due: { victimId: string; poison: Poisoning }[] = [];
    for (const [victimId, poison] of this.poisoned) {
      if (poison.roomId !== roomId || now < poison.nextTickAt) continue;
      if (poison.nextTickAt <= poison.until) due.push({ victimId, poison });
      poison.nextTickAt += POISON_TICK_MS;
      if (poison.nextTickAt > poison.until) this.poisoned.delete(victimId);
    }
    return due;
  }

  // ── Death ──────────────────────────────────────────────────────────────────

  /** Clears the dead player's effects, poison and stack, and drops their boxes (and a stomper's spill). */
  onDeath(roomId: string, id: string, level: StreakLevel, position: Point, server: Server): void {
    const active = this.effects.get(id);
    for (const effect of Object.keys(active?.until ?? {}) as MapPotionType[]) {
      if (this.has(id, effect)) server.to(roomId).emit('playerEffect', { id, effect, durationMs: 0 });
    }
    if (this.poisoned.delete(id)) server.to(roomId).emit('playerEffect', { id, effect: 'poisoned', durationMs: 0 });
    this.effects.delete(id);
    // Read before clearing; the new life count shuts out a pickup still on its way.
    const stack = this.stacks.get(id);
    this.stacks.set(id, { roomId, peak: 0, life: (stack?.life ?? 0) + 1 });
    this.drop(roomId, level, position, spillAmounts(stack?.peak ?? 0), server);
  }

  /** The normal drop for the victim's level, plus one box per amount in `spill`, scattered wider. */
  private drop(roomId: string, level: StreakLevel, at: Point, spill: number[], server: Server): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    const amounts: (number | undefined)[] = [...Array(DROPS_PER_DEATH[level]).fill(undefined), ...spill];
    const turn = Math.random() * Math.PI * 2;
    const expiresAt = Date.now() + DROP_LIFETIME_MS;
    const spots: PotionBox[] = [];
    amounts.forEach((amount, i) => {
      // Evenly round the circle, so they don't pile up.
      const angle = turn + (i / amounts.length) * Math.PI * 2;
      const [min, max] = i < DROPS_PER_DEATH[level] ? [DROP_SCATTER_MIN, DROP_SCATTER_MAX] : [SPILL_SCATTER_MIN, SPILL_SCATTER_MAX];
      const distance = min + Math.random() * (max - min);
      const free = this.physicsService.resolveGroundObstacles(
        new Vector3(at.x + Math.cos(angle) * distance, 0, at.z + Math.sin(angle) * distance),
        BOX_RADIUS,
      );
      spots.push(this.addBox(room, 'heal', free.x, free.z, expiresAt, amount));
    });
    server.to(roomId).emit('potionsAdded', { spots });
  }

  // ── Reads ──────────────────────────────────────────────────────────────────

  /** Nearest box of one of `types` within `maxDistance` (ground plane), for bots. */
  nearestSpot(roomId: string, x: number, z: number, types: PotionType[], maxDistance: number): PotionBox | null {
    let best: PotionBox | null = null;
    let bestD = maxDistance;
    for (const s of this.rooms.get(roomId)?.boxes.values() ?? []) {
      if (!types.includes(s.type)) continue;
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private addBox(room: Room, type: PotionType, x: number, z: number, expiresAt?: number, amount?: number): PotionBox {
    const box: PotionBox = { id: `p${++this.boxCount}`, type, x, y: terrainHeight(x, z) + POTION_FLOAT_HEIGHT, z };
    if (amount !== undefined) box.amount = amount;
    room.boxes.set(box.id, { ...box, expiresAt });
    return box;
  }

  /** A map box at a random walkable spot, away from the others and from `not`. */
  private placeMapBox(room: Room, type: MapPotionType, not?: Point): PotionBox {
    const avoid = [...room.boxes.values()].filter((b) => !b.expiresAt) as Point[];
    if (not) avoid.push(not);
    let pick = this.physicsService.randomSpawnPoint();
    for (let attempt = 0; attempt < 30; attempt++) {
      if (avoid.every((s) => Math.hypot(s.x - pick.x, s.z - pick.z) >= SPOT_MIN_SPACING)) break;
      pick = this.physicsService.randomSpawnPoint();
    }
    return this.addBox(room, type, pick.x, pick.z);
  }

  private spawnLater(roomId: string, type: MapPotionType, delayMs: number, server: Server, not?: Point): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    const timer = setTimeout(() => {
      room.timers.delete(timer);
      server.to(roomId).emit('potionsAdded', { spots: [this.placeMapBox(room, type, not)] });
    }, delayMs);
    room.timers.add(timer);
  }

  private async tick(roomId: string, server: Server): Promise<void> {
    const room = this.rooms.get(roomId);
    if (!room) return;
    const now = Date.now();

    const expired = [...room.boxes.values()].filter((b) => b.expiresAt && b.expiresAt <= now).map((b) => b.id);
    if (expired.length) {
      for (const id of expired) room.boxes.delete(id);
      server.to(roomId).emit('potionsRemoved', { spotIds: expired });
    }

    // Only boxes that exist before the players are read: one dropped meanwhile
    // must not go to the player who has just died and still reads as alive.
    const boxes = [...room.boxes.values()];
    if (!boxes.length) return;
    const players = await this.playersService.getAllPlayersFromRoom(roomId);
    if (Object.keys(players).length === 0) {
      this.stopRoom(roomId); // room was torn down
      return;
    }

    for (const [id, player] of Object.entries(players)) {
      if (player.isDead) {
        room.seen.delete(id);
        continue;
      }
      const here = {
        x: player.position.x,
        y: player.position.y - PLAYER_HITBOX_Y_OFFSET,
        z: player.position.z,
        at: now,
      };
      const last = room.seen.get(id);
      room.seen.set(id, here);
      const from =
        last && now - last.at <= SWEEP_MAX_AGE_MS && Math.hypot(here.x - last.x, here.z - last.z) <= SWEEP_MAX_DISTANCE
          ? last
          : here;
      for (const box of boxes) {
        if (room.boxes.get(box.id) === box && passesBox(from, here, box)) {
          await this.take(roomId, room, id, player, box, server);
        }
      }
    }
  }

  private async take(roomId: string, room: Room, id: string, player: Player, box: Box, server: Server): Promise<void> {
    // Only a stomper has no limit; a wizard who is full leaves the box on the ground.
    const stomper = player.role === 'stomper'; // no role (test harnesses) counts as wizard
    if (box.type === 'heal' && !stomper && player.health >= MAX_HEALTH) return;

    room.boxes.delete(box.id); // taken, before anything is awaited
    let health: number | null = null;
    if (box.type === 'heal') {
      const life = this.stacks.get(id)?.life ?? 0;
      // Atomic, so it never undoes a hit, revives the dead or passes the cap.
      health = await this.redisService.healIfAlive(
        `player:${roomId}:${id}`,
        box.amount ?? HEAL_AMOUNT,
        stomper ? NO_CAP : MAX_HEALTH,
      );
      if (health < 0) {
        room.boxes.set(box.id, box); // they died first: it stays
        return;
      }
      player.health = health;
      // Only if they have not died since the pickup began: the peak belongs to one life.
      if (stomper && health > MAX_HEALTH && (this.stacks.get(id)?.life ?? 0) === life) {
        const stack = this.stacks.get(id) ?? { roomId, peak: 0, life };
        stack.peak = Math.max(stack.peak, health);
        this.stacks.set(id, stack);
      }
    }
    server.to(roomId).emit('potionTaken', { spotId: box.id, playerId: id, type: box.type });

    if (box.type === 'heal') {
      if (!player.isBot) server.to(id).emit('healthRegen', { id, health });
      server.to(roomId).emit('playerHealthChanged', { id, health });
    } else {
      const durationMs = EFFECT_DURATION_MS[box.type];
      const effects = this.effects.get(id) ?? { roomId, until: {} };
      effects.until[box.type] = Date.now() + durationMs;
      this.effects.set(id, effects);
      server.to(roomId).emit('playerEffect', { id, effect: box.type, durationMs });
      this.spawnLater(roomId, box.type, MAP_POTION_RESPAWN_MS[box.type], server, box);
    }
  }
}
