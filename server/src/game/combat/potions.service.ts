// Potions: six flasks per room at random walkable spots (healing draught, haste
// elixir, volatile flask). Anyone alive who rolls within POTION_PICKUP_RADIUS
// drinks it, bots included; the spot refills POTION_RESPAWN_MS later.
// Everything is broadcast to the room so every client can draw the flasks and
// everyone's active effects (haste trail, volatile glow).
//
// Effects live in memory, like streak levels: a restart clears them.
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Server } from 'socket.io';

import { PlayersService } from '../players/players.service';
import { PhysicsService } from '../physics/physics.service';
import { RedisService } from '../redis/redis.service';
import { ManaService } from './mana.service';
import { PLAYER_HITBOX_Y_OFFSET, type Player } from '../players/players.types';
import { terrainHeight } from '../../../../shared/terrain';
import {
  HASTE_DURATION_MS,
  HASTE_MULTIPLIER,
  HEAL_AMOUNT,
  MANA_POTION_AMOUNT,
  POTION_FLOAT_HEIGHT,
  POTION_PICKUP_RADIUS,
  POTION_RESPAWN_MS,
  POTION_SPOT_COUNT,
  POTION_TYPES,
  VOLATILE_DURATION_MS,
  type PotionSpot,
  type PotionType,
} from '../../../../shared/potions';

const POTION_TICK_MS = 150;
/** Spots are kept at least this far apart where possible. */
const SPOT_MIN_SPACING = 45;
const MAX_HEALTH = 100;

export type EffectName = 'haste' | 'volatile';

interface Effects {
  hasteUntil: number;
  volatileUntil: number;
}

@Injectable()
export class PotionsService implements OnModuleDestroy {
  private readonly spots = new Map<string, PotionSpot[]>();
  private readonly intervals = new Map<string, NodeJS.Timeout>();
  private readonly respawnTimers = new Set<NodeJS.Timeout>();
  private readonly effects = new Map<string, Effects>();

  constructor(
    private readonly playersService: PlayersService,
    private readonly physicsService: PhysicsService,
    private readonly redisService: RedisService,
    private readonly manaService: ManaService,
  ) {}

  onModuleDestroy() {
    for (const i of this.intervals.values()) clearInterval(i);
    for (const t of this.respawnTimers) clearTimeout(t);
  }

  // ── Room lifecycle ─────────────────────────────────────────────────────────

  startRoom(roomId: string, server: Server): void {
    if (this.intervals.has(roomId)) return;
    this.spots.set(roomId, this.placeSpots());
    server.to(roomId).emit('potionsState', { spots: this.spots.get(roomId) });
    const interval = setInterval(() => {
      this.tick(roomId, server).catch((err) => console.error(`[Potions] tick(${roomId}) threw:`, err));
    }, POTION_TICK_MS);
    this.intervals.set(roomId, interval);
  }

  stopRoom(roomId: string): void {
    const interval = this.intervals.get(roomId);
    if (interval) clearInterval(interval);
    this.intervals.delete(roomId);
    this.spots.delete(roomId);
  }

  /** What a joining player needs: the flasks, and everyone's active effects. */
  snapshotFor(roomId: string, playerIds: string[]) {
    const now = Date.now();
    const effects: { id: string; effect: EffectName; durationMs: number }[] = [];
    for (const id of playerIds) {
      const e = this.effects.get(id);
      if (!e) continue;
      if (e.hasteUntil > now) effects.push({ id, effect: 'haste', durationMs: e.hasteUntil - now });
      if (e.volatileUntil > now) effects.push({ id, effect: 'volatile', durationMs: e.volatileUntil - now });
    }
    return { spots: this.spots.get(roomId) ?? [], effects };
  }

  forgetPlayer(id: string): void {
    this.effects.delete(id);
  }

  // ── Effects ────────────────────────────────────────────────────────────────

  /** Movement speed multiplier from active effects (bots use it; clients apply their own). */
  speedMultiplier(id: string): number {
    const e = this.effects.get(id);
    return e && e.hasteUntil > Date.now() ? HASTE_MULTIPLIER : 1;
  }

  /**
   * Called on death: clears the player's effects (telling the room) and
   * returns whether a volatile flask was active, i.e. whether they explode.
   */
  onDeath(roomId: string, id: string, server: Server): boolean {
    const e = this.effects.get(id);
    if (!e) return false;
    const now = Date.now();
    const volatile = e.volatileUntil > now;
    if (e.hasteUntil > now) server.to(roomId).emit('playerEffect', { id, effect: 'haste', durationMs: 0 });
    if (volatile) server.to(roomId).emit('playerEffect', { id, effect: 'volatile', durationMs: 0 });
    this.effects.delete(id);
    return volatile;
  }

  /** Nearest available flask of one of `types` within `maxDistance` (ground plane), for bots. */
  nearestSpot(roomId: string, x: number, z: number, types: PotionType[], maxDistance: number): PotionSpot | null {
    let best: PotionSpot | null = null;
    let bestD = maxDistance;
    for (const s of this.spots.get(roomId) ?? []) {
      if (!s.available || !types.includes(s.type)) continue;
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private placeSpots(): PotionSpot[] {
    const spots: PotionSpot[] = [];
    for (let i = 0; i < POTION_SPOT_COUNT; i++) {
      let pick = this.physicsService.randomSpawnPoint();
      for (let attempt = 0; attempt < 30; attempt++) {
        if (spots.every((s) => Math.hypot(s.x - pick.x, s.z - pick.z) >= SPOT_MIN_SPACING)) break;
        pick = this.physicsService.randomSpawnPoint();
      }
      spots.push({
        id: i,
        type: POTION_TYPES[i % POTION_TYPES.length],
        x: pick.x,
        y: terrainHeight(pick.x, pick.z) + POTION_FLOAT_HEIGHT,
        z: pick.z,
        available: true,
      });
    }
    return spots;
  }

  private async tick(roomId: string, server: Server): Promise<void> {
    const spots = this.spots.get(roomId);
    if (!spots || !spots.some((s) => s.available)) return;
    const players = await this.playersService.getAllPlayersFromRoom(roomId);
    if (Object.keys(players).length === 0) {
      this.stopRoom(roomId); // room was torn down
      return;
    }

    for (const spot of spots) {
      if (!spot.available) continue;
      for (const [id, player] of Object.entries(players)) {
        if (player.isDead) continue;
        const cx = player.position.x;
        const cy = player.position.y - PLAYER_HITBOX_Y_OFFSET;
        const cz = player.position.z;
        if (Math.hypot(cx - spot.x, cz - spot.z) > POTION_PICKUP_RADIUS || Math.abs(cy - spot.y) > 3) continue;
        await this.drink(roomId, id, player, spot, server);
        break;
      }
    }
  }

  private async drink(roomId: string, id: string, player: Player, spot: PotionSpot, server: Server): Promise<void> {
    spot.available = false;
    server.to(roomId).emit('potionTaken', { spotId: spot.id, playerId: id, type: spot.type });

    const timer = setTimeout(() => {
      this.respawnTimers.delete(timer);
      if (this.spots.get(roomId)?.includes(spot)) {
        spot.available = true;
        server.to(roomId).emit('potionRespawned', { spotId: spot.id });
      }
    }, POTION_RESPAWN_MS);
    this.respawnTimers.add(timer);

    await this.apply(roomId, id, player, spot.type, server);
  }

  private async apply(roomId: string, id: string, player: Player, type: PotionType, server: Server): Promise<void> {
    if (type === 'heal') {
      const health = Math.min(MAX_HEALTH, player.health + HEAL_AMOUNT);
      await this.redisService.hSet(`player:${roomId}:${id}`, { health: String(health) });
      if (!player.isBot) server.to(id).emit('healthRegen', { id, health });
      server.to(roomId).emit('playerHealthChanged', { id, health });
      return;
    }
    if (type === 'mana') {
      this.manaService.gain(roomId, id, MANA_POTION_AMOUNT, server);
      return;
    }
    const e = this.effects.get(id) ?? { hasteUntil: 0, volatileUntil: 0 };
    const durationMs = type === 'haste' ? HASTE_DURATION_MS : VOLATILE_DURATION_MS;
    if (type === 'haste') e.hasteUntil = Date.now() + durationMs;
    else e.volatileUntil = Date.now() + durationMs;
    this.effects.set(id, e);
    server.to(roomId).emit('playerEffect', { id, effect: type, durationMs });
  }
}
