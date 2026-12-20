// Stun traps (rules in shared/traps.ts). A trap is known only to its owner:
// placing, removing and springing are told to the owner alone, and the
// victim only learns they're stunned. Bots don't place traps but can step on
// them and are frozen by a stun like anyone else.
//
// In memory, like potions and streaks: a restart clears traps and stuns.
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Server } from 'socket.io';

import { PlayersService } from '../players/players.service';
import { PLAYER_HEIGHT } from '../players/players.types';
import { ManaService } from './mana.service';
import { TRAP_MANA_COST } from '../../../../shared/mana';
import { terrainHeight } from '../../../../shared/terrain';
import {
  STUN_DURATION_MS,
  STUN_IMMUNITY_MS,
  TRAP_ARM_MS,
  TRAP_MAX_ACTIVE,
  TRAP_TRIGGER_HEIGHT,
  TRAP_TRIGGER_RADIUS,
  type TrapInfo,
} from '../../../../shared/traps';

const TRAP_TICK_MS = 100;

interface Trap {
  id: string;
  ownerId: string;
  x: number;
  y: number;
  z: number;
  /** Can't spring before this. */
  armedAt: number;
}

@Injectable()
export class TrapsService implements OnModuleDestroy {
  private readonly traps = new Map<string, Trap[]>(); // roomId -> traps
  private readonly intervals = new Map<string, NodeJS.Timeout>();
  private readonly stunnedUntil = new Map<string, number>();
  private nextId = 1;

  /** Set by CombatService: drops the victim's shield. */
  onStun: ((roomId: string, id: string, server: Server) => void) | null = null;

  constructor(
    private readonly playersService: PlayersService,
    private readonly manaService: ManaService,
  ) {}

  onModuleDestroy() {
    for (const i of this.intervals.values()) clearInterval(i);
  }

  // ── Room lifecycle ─────────────────────────────────────────────────────────

  startRoom(roomId: string, server: Server): void {
    if (this.intervals.has(roomId)) return;
    this.traps.set(roomId, []);
    const interval = setInterval(() => {
      this.tick(roomId, server).catch((err) => console.error(`[Traps] tick(${roomId}) threw:`, err));
    }, TRAP_TICK_MS);
    this.intervals.set(roomId, interval);
  }

  stopRoom(roomId: string): void {
    const interval = this.intervals.get(roomId);
    if (interval) clearInterval(interval);
    this.intervals.delete(roomId);
    this.traps.delete(roomId);
  }

  /** A player left: their traps go, and so does any stun on them. */
  forgetPlayer(id: string, server?: Server): void {
    this.stunnedUntil.delete(id);
    for (const [roomId, list] of this.traps) {
      for (const t of list) if (t.ownerId === id) server?.to(roomId).emit('enemyTrapRemoved', { id: t.id });
      this.traps.set(roomId, list.filter((t) => t.ownerId !== id));
    }
  }

  // ── Stun ───────────────────────────────────────────────────────────────────

  isStunned(id: string): boolean {
    return (this.stunnedUntil.get(id) ?? 0) > Date.now();
  }

  /** Death ends a stun (the respawned player shouldn't arrive frozen). */
  clearStun(id: string): void {
    this.stunnedUntil.delete(id);
  }

  // ── Placing ────────────────────────────────────────────────────────────────

  /** Drops a trap at the owner's feet, if they're alive, not stunned and have the mana. */
  async place(roomId: string, ownerId: string, server: Server): Promise<void> {
    const list = this.traps.get(roomId);
    if (!list) return;
    if (this.isStunned(ownerId)) return;
    if (!this.manaService.canSpend(ownerId, TRAP_MANA_COST)) {
      this.manaService.resync(ownerId, server); // the client guessed wrong: catch it up
      return;
    }
    const owner = await this.playersService.getPlayerFromRoom(roomId, ownerId);
    if (!owner || owner.isDead) return;
    if (!this.manaService.spend(roomId, ownerId, TRAP_MANA_COST, server)) return;

    const now = Date.now();
    const { x, z } = owner.position;
    // Always on the terrain itself, even if the owner is jumping or on a canopy.
    const y = terrainHeight(x, z);
    const trap: Trap = { id: `t${this.nextId++}`, ownerId, x, y, z, armedAt: now + TRAP_ARM_MS };

    const mine = list.filter((t) => t.ownerId === ownerId);
    if (mine.length >= TRAP_MAX_ACTIVE) this.remove(roomId, mine[0], server);
    list.push(trap);
    server.to(ownerId).emit('trapPlaced', { trap: this.info(trap, now) });
    // Everyone else gets only a faint glow at its centre.
    server.to(roomId).except(ownerId).emit('enemyTrap', { id: trap.id, x, y, z });
  }

  /** Enemy traps a joining player should see (faint centre glow). */
  enemyTrapsFor(roomId: string, playerId: string): { id: string; x: number; y: number; z: number }[] {
    return (this.traps.get(roomId) ?? [])
      .filter((t) => t.ownerId !== playerId)
      .map(({ id, x, y, z }) => ({ id, x, y, z }));
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private info(t: Trap, now: number): TrapInfo {
    return { id: t.id, x: t.x, y: t.y, z: t.z, armsInMs: Math.max(0, t.armedAt - now) };
  }

  private remove(roomId: string, trap: Trap, server: Server): void {
    const list = this.traps.get(roomId);
    if (!list) return;
    const i = list.indexOf(trap);
    if (i >= 0) list.splice(i, 1);
    server.to(trap.ownerId).emit('trapRemoved', { id: trap.id });
    server.to(roomId).except(trap.ownerId).emit('enemyTrapRemoved', { id: trap.id });
  }

  private async tick(roomId: string, server: Server): Promise<void> {
    const list = this.traps.get(roomId);
    if (!list || list.length === 0) return;
    const now = Date.now();
    const players = await this.playersService.getAllPlayersFromRoom(roomId);
    for (const trap of [...list]) {
      if (trap.armedAt > now) continue;
      for (const [id, p] of Object.entries(players)) {
        if (id === trap.ownerId || p.isDead) continue; // owners never spring their own traps
        // Still stunned, or just out of one: a second trap can't chain-lock them.
        if ((this.stunnedUntil.get(id) ?? 0) + STUN_IMMUNITY_MS > now) continue;
        const feetY = p.position.y - PLAYER_HEIGHT;
        if (Math.hypot(p.position.x - trap.x, p.position.z - trap.z) > TRAP_TRIGGER_RADIUS) continue;
        if (feetY - terrainHeight(p.position.x, p.position.z) > TRAP_TRIGGER_HEIGHT) continue; // airborne / on a canopy
        this.spring(roomId, trap, id, p.username, server, now);
        break;
      }
    }
  }

  private spring(roomId: string, trap: Trap, victimId: string, victimName: string, server: Server, now: number): void {
    this.remove(roomId, trap, server);
    this.stunnedUntil.set(victimId, now + STUN_DURATION_MS);
    this.onStun?.(roomId, victimId, server);
    server.to(victimId).emit('youStunned', { durationMs: STUN_DURATION_MS });
    server.to(trap.ownerId).emit('trapSprung', {
      trapId: trap.id,
      victimId,
      victimName,
      durationMs: STUN_DURATION_MS,
    });
  }
}
