// Mana (rules in shared/mana.ts), in memory like potions: a restart
// refills everyone. Regeneration is computed lazily from timestamps whenever a
// player's mana is read or changed, so the only periodic work is the room tick
// that tells each real player their own mana. The room only learns a wizard's
// orb level (four steps, bots included), and only when it changes.
//
// A player has no entry until something touches their mana; "no entry" means
// full mana, which is also what clients assume until the first 'manaChanged'.
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Server } from 'socket.io';

import { BOT_ID_PREFIX } from '../bots/bots.constants';
import {
  MANA_MAX,
  manaAfterRegen,
  orbLevelOf,
  type OrbLevel,
} from '../../../../shared/mana';

/** While regenerating, a real player is sent their mana this often. */
export const MANA_TICK_MS = 250;

interface ManaState {
  roomId: string;
  isBot: boolean;
  mana: number;
  /** When `mana` was last brought up to date. */
  at: number;
  /** Last cast or hit; regeneration speeds up MANA_IDLE_AFTER_MS later. */
  activityAt: number;
  /** What the owner was last told (whole mana + lock), to skip redundant sends. */
  sentMana: number;
  /** Their connection dropped: nothing refills until they are back. */
  paused?: boolean;
  /** The orb level the room was last told. */
  orb: OrbLevel;
}

@Injectable()
export class ManaService implements OnModuleDestroy {
  private readonly states = new Map<string, ManaState>();
  private readonly intervals = new Map<string, NodeJS.Timeout>();

  onModuleDestroy() {
    for (const i of this.intervals.values()) clearInterval(i);
  }

  // ── Room lifecycle ─────────────────────────────────────────────────────────

  startRoom(roomId: string, server: Server): void {
    if (this.intervals.has(roomId)) return;
    const interval = setInterval(() => this.tick(roomId, server), MANA_TICK_MS);
    this.intervals.set(roomId, interval);
  }

  stopRoom(roomId: string): void {
    const interval = this.intervals.get(roomId);
    if (interval) clearInterval(interval);
    this.intervals.delete(roomId);
    for (const [id, s] of this.states) if (s.roomId === roomId) this.states.delete(id);
  }

  forgetPlayer(id: string): void {
    this.states.delete(id);
  }

  // ── Reads ──────────────────────────────────────────────────────────────────

  /** Current mana (full if the player has no entry yet). */
  manaOf(id: string, now = Date.now()): number {
    const s = this.states.get(id);
    return s ? this.refresh(s, now).mana : MANA_MAX;
  }

  canSpend(id: string, amount: number, now = Date.now()): boolean {
    return this.manaOf(id, now) >= amount;
  }

  /** The orb level the room sees. */
  orbOf(id: string): OrbLevel {
    return this.states.get(id)?.orb ?? 3;
  }

  /** Orbs that aren't full, for someone who has just arrived. */
  orbsIn(roomId: string): { id: string; level: OrbLevel }[] {
    return [...this.states]
      .filter(([, s]) => s.roomId === roomId && s.orb !== 3)
      .map(([id, s]) => ({ id, level: s.orb }));
  }

  // ── Changes ────────────────────────────────────────────────────────────────

  /**
   * Takes `amount` if the player has it. `activity` marks it a cast (restarts
   * the fast-regeneration idle window). A refusal re-tells the player their
   * real mana, so a client that guessed wrong catches up.
   */
  spend(
    roomId: string,
    id: string,
    amount: number,
    server: Server,
    opts: { activity?: boolean; isBot?: boolean } = {},
    now = Date.now(),
  ): boolean {
    const s = this.ensure(roomId, id, opts.isBot ?? false, now);
    if (s.mana < amount) {
      this.send(id, s, server);
      return false;
    }
    s.mana -= amount;
    if (opts.activity) s.activityAt = now;
    this.send(id, s, server);
    return true;
  }

  /** Any hit taken (blocked or not) restarts the fast-regeneration idle window. */
  noteHit(roomId: string, id: string, now = Date.now()): void {
    this.ensure(roomId, id, false, now).activityAt = now;
  }

  /** A raised shield blocked a hit: the blocker earns `gain` mana (capped at max). */
  blockHit(roomId: string, id: string, gain: number, server: Server, now = Date.now()): void {
    const s = this.ensure(roomId, id, false, now);
    s.activityAt = now;
    s.mana = Math.min(MANA_MAX, s.mana + gain);
    this.send(id, s, server);
  }

  /** Adds mana, capped at max. */
  gain(roomId: string, id: string, amount: number, server: Server, now = Date.now()): void {
    const s = this.ensure(roomId, id, false, now);
    s.mana = Math.min(MANA_MAX, s.mana + amount);
    this.send(id, s, server);
  }

  /** Respawn: full mana. */
  reset(roomId: string, id: string, server: Server, now = Date.now()): void {
    const s = this.ensure(roomId, id, false, now);
    s.mana = MANA_MAX;
    s.activityAt = now;
    this.send(id, s, server);
  }

  /** Stops the refill while a player is away, and starts it again from there. */
  setPaused(id: string, paused: boolean, now = Date.now()): void {
    const s = this.states.get(id);
    if (s) this.refresh(s, now).paused = paused;
  }

  /** Tells a player their own mana, and the room their orb level if it changed. */
  resync(id: string, server: Server, now = Date.now()): void {
    const s = this.states.get(id);
    if (s) this.send(id, this.refresh(s, now), server);
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private ensure(roomId: string, id: string, isBot: boolean, now: number): ManaState {
    let s = this.states.get(id);
    if (!s) {
      s = {
        roomId,
        isBot: isBot || id.startsWith(BOT_ID_PREFIX), // bots have no socket to tell
        mana: MANA_MAX,
        at: now,
        activityAt: 0,
        sentMana: MANA_MAX,
        orb: 3,
      };
      this.states.set(id, s);
    }
    if (isBot) s.isBot = true;
    return this.refresh(s, now);
  }

  /** Brings regeneration up to `now`. */
  private refresh(s: ManaState, now: number): ManaState {
    if (now > s.at) {
      if (s.paused) s.activityAt += now - s.at; // the wait for fast refills stands still too
      else s.mana = manaAfterRegen(s.mana, s.at, now, s.activityAt);
      s.at = now;
    }
    return s;
  }

  private send(id: string, s: ManaState, server: Server): void {
    if (!s.isBot) {
      s.sentMana = Math.floor(s.mana);
      // Whole mana, rounded down: the client never thinks it can afford what the server won't.
      server.to(id).emit('manaChanged', { mana: s.sentMana });
    }
    this.shareOrb(id, s, server);
  }

  private shareOrb(id: string, s: ManaState, server: Server): void {
    const level = orbLevelOf(Math.floor(s.mana));
    if (level === s.orb) return;
    s.orb = level;
    server.to(s.roomId).emit('orbLevel', { id, level });
  }

  private tick(roomId: string, server: Server): void {
    const now = Date.now();
    for (const [id, s] of this.states) {
      if (s.roomId !== roomId) continue;
      this.refresh(s, now);
      if (s.isBot) this.shareOrb(id, s, server);
      else if (Math.floor(s.mana) !== s.sentMana) this.send(id, s, server);
    }
  }
}
