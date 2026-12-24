import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';

import { type PlayerSocket } from '../players/players.types';
import { BODY_STAYS_MS, LEAVE_BODY_MS, VISIT_KEPT_MS } from './visits.constants';

interface Away {
  since: number;
  timers: NodeJS.Timeout[];
}

/** One player's stay in one room, from joining until they leave or stay away too long. */
export interface Visit {
  /** Player.playerId. The whole room knows it, so it proves nothing. */
  readonly id: string;
  readonly roomId: string;
  readonly username: string;
  readonly accountId?: number;
  readonly joinedAt: number;
  /** The connection that plays this visit; null while they are away. */
  socket: PlayerSocket | null;
  /** Set while they are away. A new object each time, which is how a timer knows it is out of date. */
  away: Away | null;
  /** They pressed Leave in a fight: the body stays a moment, but there is no coming back. */
  leaving: boolean;
}

const sha256 = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Who is playing, and how they prove it when they come back on another
 * connection: by account when logged in, or else by a secret token given to
 * them on joining, of which only the hash is kept.
 *
 * Keeps the visits and their clocks only. What going away, returning and
 * leaving do to a player is GameGateway's.
 */
@Injectable()
export class VisitsService {
  private readonly visits = new Map<string, Visit>();
  private readonly byAccount = new Map<number, Visit>();
  private readonly byToken = new Map<string, Visit>();

  /** `resumeToken` is only for guests, and only for this socket: never send it to a room or log it. */
  start(id: string, roomId: string, socket: PlayerSocket, now = Date.now()): { visit: Visit; resumeToken?: string } {
    const visit: Visit = {
      id, roomId, socket, username: socket.username, accountId: socket.accountId, joinedAt: now, away: null, leaving: false,
    };
    this.visits.set(id, visit);
    if (visit.accountId) {
      this.byAccount.set(visit.accountId, visit);
      return { visit };
    }
    const resumeToken = randomBytes(32).toString('base64url');
    this.byToken.set(sha256(resumeToken), visit);
    return { visit, resumeToken };
  }

  get(id: string): Visit | null {
    return this.visits.get(id) ?? null;
  }

  /** The visit this connection is playing. */
  playedBy(socket: PlayerSocket): Visit | null {
    const visit = socket.data.playerId ? this.visits.get(socket.data.playerId) : undefined;
    return visit?.socket === socket ? visit : null;
  }

  /** The visit this person can (still) play, on whatever connection it is now. */
  find(socket: PlayerSocket, resumeToken: unknown): Visit | null {
    const played = this.playedBy(socket);
    if (played) return played;
    if (socket.accountId) return this.byAccount.get(socket.accountId) ?? null;
    if (typeof resumeToken !== 'string' || !resumeToken || resumeToken.length > 100) return null;
    return this.byToken.get(sha256(resumeToken)) ?? null;
  }

  /** They are back, or on another connection. */
  attach(visit: Visit, socket: PlayerSocket): void {
    this.stopClock(visit);
    visit.socket = socket;
  }

  /** The connection is gone: calls `bodyGone` after BODY_STAYS_MS and `end` after VISIT_KEPT_MS, unless they return. */
  goAway(visit: Visit, bodyGone: () => void, end: () => void, now = Date.now()): void {
    visit.socket = null;
    this.startClock(visit, now, [[BODY_STAYS_MS, bodyGone], [VISIT_KEPT_MS, end]]);
  }

  /** They pressed Leave in a fight: nobody can return to this visit, and `end` is called shortly. */
  startLeaving(visit: Visit, end: () => void, now = Date.now()): void {
    visit.socket = null;
    visit.leaving = true;
    this.forgetProof(visit);
    this.startClock(visit, now, [[LEAVE_BODY_MS, end]]);
  }

  /** False if it had already ended. */
  end(visit: Visit): boolean {
    this.stopClock(visit);
    if (this.visits.get(visit.id) !== visit) return false;
    this.visits.delete(visit.id);
    this.forgetProof(visit);
    visit.socket = null;
    return true;
  }

  /** The room was removed; its number will be reused. */
  clearRoom(roomId: string): void {
    for (const visit of [...this.visits.values()]) if (visit.roomId === roomId) this.end(visit);
  }

  private startClock(visit: Visit, since: number, steps: [number, () => void][]): void {
    this.stopClock(visit);
    const away: Away = { since, timers: [] };
    visit.away = away;
    for (const [ms, act] of steps) {
      away.timers.push(
        setTimeout(() => {
          // They came back, or the visit ended, as this was about to run.
          if (visit.away !== away || this.visits.get(visit.id) !== visit) return;
          try {
            act();
          } catch (err) {
            console.error(`[Visits] Away timer of ${visit.id} threw:`, err);
          }
        }, ms),
      );
    }
  }

  private stopClock(visit: Visit): void {
    for (const timer of visit.away?.timers ?? []) clearTimeout(timer);
    visit.away = null;
  }

  private forgetProof(visit: Visit): void {
    if (visit.accountId && this.byAccount.get(visit.accountId) === visit) this.byAccount.delete(visit.accountId);
    for (const [hash, of] of this.byToken) if (of === visit) this.byToken.delete(hash);
  }
}
