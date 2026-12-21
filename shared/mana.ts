// Mana, shared by the server (rules) and the client (HUD, local gating).
// One bar per player. Fireballs spend it; a raised shield is
// free to hold but each blast it blocks drains it, and at 0 the shield breaks.
//
// Self-contained (no imports), like shared/levels.ts.

export const MANA_MAX = 100;
/** Regeneration per second in the middle of a fight... */
export const MANA_REGEN_PER_S = 2;
/** ...and once the player has neither cast nor been hit for MANA_IDLE_AFTER_MS. */
export const MANA_REGEN_IDLE_PER_S = 2;
export const MANA_IDLE_AFTER_MS = 4_000;

/** One fireball. */
export const FIREBALL_MANA_COST = 10;

/** Mana a shield earns for blocking a normal direct hit... */
export const SHIELD_HIT_MANA_GAIN = 15;
/**
 * ...where a normal direct hit is this much damage (blast centre + direct-hit
 * bonus at level 1; keep in step with server/src/game/combat/explosion.ts).
 * Weaker splash earns proportionally less, a streak-empowered hit more.
 */
export const SHIELD_REFERENCE_DAMAGE = 45;

export const MANA_COLOR = '#3b82f6';

/** What everyone can see of a wizard's mana, as the look of their orb: 0 gone (can't cast) to 3 bright. */
export type OrbLevel = 0 | 1 | 2 | 3;
export const ORB_MEDIUM_FROM = 35;
export const ORB_BRIGHT_FROM = 70;

export function orbLevelOf(mana: number): OrbLevel {
  if (mana < FIREBALL_MANA_COST) return 0;
  if (mana < ORB_MEDIUM_FROM) return 1;
  return mana < ORB_BRIGHT_FROM ? 2 : 3;
}

/** Mana a shield EARNS by blocking a hit that would have dealt `damage` (holding it is free). */
export function shieldBlockGain(damage: number): number {
  return (SHIELD_HIT_MANA_GAIN * Math.max(0, damage)) / SHIELD_REFERENCE_DAMAGE;
}

/**
 * Mana at `toMs` for someone holding `mana` at `fromMs` whose last cast or hit
 * was at `activityMs`: slow regeneration until MANA_IDLE_AFTER_MS after that,
 * fast afterwards. Capped at MANA_MAX.
 */
export function manaAfterRegen(mana: number, fromMs: number, toMs: number, activityMs: number): number {
  if (toMs <= fromMs || mana >= MANA_MAX) return Math.min(MANA_MAX, mana);
  const fastFrom = Math.max(fromMs, activityMs + MANA_IDLE_AFTER_MS);
  const slowMs = Math.max(0, Math.min(toMs, fastFrom) - fromMs);
  const fastMs = Math.max(0, toMs - fastFrom);
  return Math.min(MANA_MAX, mana + (slowMs * MANA_REGEN_PER_S + fastMs * MANA_REGEN_IDLE_PER_S) / 1000);
}
