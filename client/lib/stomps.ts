// Stomps waiting to be drawn, in plain module memory like lib/fireballs.ts: the
// player's own slam (at once, without waiting for the server) and everyone
// else's 'stomped' events go in, StompRenderer takes them out.
import type { Vec3Like } from '../../shared/fireball';

/** 'stomped': where the stomper's feet were, and how far the wave reaches, and its damage multiplier (distancePower). */
export interface StompedPayload {
  id: string;
  point: Vec3Like;
  radius: number;
  power: number;
}

const MAX_PENDING = 8;
const pending: StompedPayload[] = [];

export function queueStomp(stomp: StompedPayload) {
  if (pending.length < MAX_PENDING) pending.push(stomp);
}
export const takeStomp = (): StompedPayload | undefined => pending.shift();
export function resetStomps() {
  pending.length = 0;
}
