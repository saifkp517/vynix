// Which of its two attacks a bot uses this tick. Both spend the same mana bar.

import { FIREBALL_MANA_COST } from '../../../../shared/mana';
import { STOMP_MANA_COST } from '../../../../shared/stomp';
import {
  BOT_HEIGHT_SLAM_DROP,
  BOT_HEIGHT_SLAM_MIN_DAMAGE,
  BOT_SLAM_RESERVE_RANGE,
  BOT_STOMP_RANGE,
} from './bots.constants';
import type { LeapPlan } from './bots.air';

export interface AttackSituation {
  distance: number;
  /** Past its reaction delay on this target. */
  reacted: boolean;
  mana: number;
  fireReady: boolean;
  /** On the way to a perch. */
  planning: boolean;
  /** The leap it could slam with from where it stands; null if it has none or the slam isn't ready. */
  leap: Pick<LeapPlan, 'drop' | 'damage'> | null;
}

/**
 * Slam when the target is close, or when the drop makes it worth it from where
 * the bot stands. Otherwise a fireball, but on the way to a perch only at
 * someone who has come close (the mana is for the slam, and the target should
 * still be there for it), and up close none that would leave too little for a
 * slam it could have afforded.
 */
export function pickAttack(s: AttackSituation): 'slam' | 'fireball' | null {
  if (!s.reacted) return null;
  if (s.mana >= STOMP_MANA_COST && s.leap) {
    const high = s.leap.drop >= BOT_HEIGHT_SLAM_DROP && s.leap.damage >= BOT_HEIGHT_SLAM_MIN_DAMAGE;
    // A bot on its way up doesn't settle for a slam on the flat.
    if (high || (!s.planning && s.distance <= BOT_STOMP_RANGE)) return 'slam';
  }
  if (s.planning && s.distance > BOT_STOMP_RANGE) return null;
  const reserve = s.distance <= BOT_SLAM_RESERVE_RANGE && s.mana >= STOMP_MANA_COST ? STOMP_MANA_COST : 0;
  return s.fireReady && s.mana >= FIREBALL_MANA_COST + reserve ? 'fireball' : null;
}
