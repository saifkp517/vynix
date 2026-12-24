import { type Vector3 } from 'three';

import { MAP_HALF_EXTENT } from '../../../../shared/terrain';
import { PLAYER_HEIGHT } from '../players/players.types';

// What the client's own movement can do (TPP.tsx). Everyone is held to the touch
// joystick's speed, the fastest there is: the server can't tell it from a keyboard.
const RUN_SPEED = 36;
const GRAVITY = 39.2;
const CANOPY_JUMP_SPEED = 30;
/** The longest a client moves in one frame, so the most between two messages. */
const MAX_FRAME_S = 0.27;
/** How slowly a push wears off in the air: it carries its speed divided by this. */
const PUSH_DRAG = 1.1;

// Room for what the server can't see: timing, contacts, rounding.
const SPEED_MARGIN = 1.15;
const HEIGHT_MARGIN = 2.5;
const EDGE_MARGIN = 10;
/** Running allowance saved up while the messages come steadily... */
const STEADY_S = 0.5;
/** ...and while none came, for they then arrive all at once (a stalled connection). */
const STALL_S = 3;
/** Pauses longer than this are a stall. */
const STALL_MS = 250;
/** The burst after a stall is over by then. */
const BURST_MS = 1000;
/** Clients see a speed potion end this much later at most. */
const SPEED_ENDS_MS = 1000;
/** From sending a push until the client must have felt it. */
const PUSH_ARRIVES_MS = 2000;
/** Longer than any real fall with a slam's hang in it. Each push adds to it. */
const MAX_AIR_MS = 8000;
const PUSH_AIR_MS = 3000;
/** After the server placed someone: messages sent before they heard of it may still come. */
const PLACED_MS = 1500;
/** Closer than this to where they were placed: they have heard. */
const ARRIVED = 25;

interface Push {
  at: number;
  /** Units it may carry sideways. */
  carry: number;
  up: number;
}

interface Track {
  /** The last position accepted: the player record's own object, so a new one there means the server placed them. */
  position: Vector3;
  at: number;
  placedAt: number;
  arrived: boolean;
  /** Units the player may still run. */
  allowance: number;
  stalledUntil: number;
  /** A speed potion, and until when it still counts. */
  fast?: { speed: number; until: number };
  /** Height of the last footing, on the ground however steep: players climb cliffs by jumping at them. */
  footing: number;
  /** When they were last seen leaving it; null while they are on it. */
  airborneAt: number | null;
  pushes: Push[];
}

/** 'ignore': from before they heard where the server put them. */
export type Verdict = 'ok' | 'ignore' | 'reject';

/**
 * Checks the positions clients report against what movement allows: speed, height
 * and jumps. It doesn't replay movement, so it only stops what is clearly impossible:
 * teleporting, running too fast, flying, leaving the map.
 */
export class MovementGuard {
  private readonly tracks = new Map<string, Track>();

  constructor(
    private readonly world: {
      groundAt(x: number, z: number): number;
      /** Is there something other than the ground to stand on, right under someone at (x, y, z)? */
      onCanopy(x: number, y: number, z: number): boolean;
    },
  ) {}

  forget(id: string): void {
    this.tracks.delete(id);
  }

  /** The server is pushing this player: they may go farther and higher for a while. */
  push(id: string, impulse: { x: number; y: number; z: number }, now: number): void {
    this.tracks.get(id)?.pushes.push({
      at: now,
      carry: (Math.hypot(impulse.x, impulse.z) / PUSH_DRAG) * SPEED_MARGIN,
      up: Math.max(0, impulse.y),
    });
  }

  /**
   * May the player go from `current` (their record's position) to `next`?
   * `speed` multiplies how fast they may run.
   */
  check(id: string, current: Vector3, next: Vector3, speed: number, now: number): Verdict {
    let t = this.tracks.get(id);
    if (!t || t.position !== current) {
      t = {
        position: current, at: now, placedAt: now, arrived: false, allowance: RUN_SPEED * STEADY_S, stalledUntil: 0,
        footing: current.y, airborneAt: null, pushes: [],
      };
      this.tracks.set(id, t);
    }
    if (!t.arrived) {
      if (Math.hypot(next.x - current.x, next.z - current.z) <= ARRIVED) t.arrived = true;
      else return now - t.placedAt < PLACED_MS ? 'ignore' : 'reject';
    }

    if (speed > 1) t.fast = { speed, until: now + SPEED_ENDS_MS };
    const run = RUN_SPEED * (t.fast && now < t.fast.until ? t.fast.speed : 1) * SPEED_MARGIN;
    const passed = now - t.at;
    t.at = now;
    if (passed > STALL_MS) t.stalledUntil = now + BURST_MS;
    t.allowance = Math.min(t.allowance + (run * passed) / 1000, run * (now < t.stalledUntil ? STALL_S : STEADY_S));

    const ground = this.world.groundAt(next.x, next.z) + PLAYER_HEIGHT;
    if (next.y < ground) next.y = ground; // nobody hides in the ground
    const standing = next.y - ground < HEIGHT_MARGIN || this.world.onCanopy(next.x, next.y, next.z);

    const distance = Math.hypot(next.x - t.position.x, next.z - t.position.z);
    const carry = t.pushes.reduce((sum, p) => sum + p.carry, 0);
    const up = CANOPY_JUMP_SPEED + t.pushes.reduce((sum, p) => sum + p.up, 0);
    const possible =
      distance <= Math.min(t.allowance, run * MAX_FRAME_S) + carry &&
      next.y - t.footing <= (up * up) / (2 * GRAVITY) + HEIGHT_MARGIN &&
      Math.abs(next.x) <= MAP_HALF_EXTENT + EDGE_MARGIN &&
      Math.abs(next.z) <= MAP_HALF_EXTENT + EDGE_MARGIN &&
      (standing || t.airborneAt === null || now - t.airborneAt <= MAX_AIR_MS + t.pushes.length * PUSH_AIR_MS);
    if (!possible) return 'reject';

    // Pushes pay for what running doesn't, oldest first.
    let extra = distance - t.allowance;
    t.allowance = Math.max(0, t.allowance - distance);
    for (const p of t.pushes) {
      const used = Math.min(p.carry, Math.max(0, extra));
      p.carry -= used;
      extra -= used;
    }

    if (standing) {
      t.footing = next.y;
      t.airborneAt = null;
      t.pushes = t.pushes.filter((p) => now - p.at < PUSH_ARRIVES_MS);
    } else {
      t.airborneAt ??= now;
    }
    t.footing = Math.min(t.footing, next.y);
    t.position = next;
    return 'ok';
  }

  /** The server put them back at `position`, on solid footing. */
  putBack(id: string, position: Vector3, now: number): void {
    const t = this.tracks.get(id);
    if (!t) return;
    t.position = position;
    t.placedAt = now;
    t.arrived = false; // what they send until they hear of it is of no use
    t.footing = position.y;
    if (t.airborneAt !== null) t.airborneAt = now;
  }
}
