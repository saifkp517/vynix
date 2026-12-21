// Potions: boxes hovering over the ground. Health boxes drop when a player
// dies (a stomper's stack of extra health spills too); speed, poison and
// invincibility appear rarely on the map and their effects last a while.
// Coming near a box takes it. Shared by the server (rules) and the client (looks).
//
// Self-contained (no imports), like shared/fireball.ts.

export type PotionType = 'heal' | 'speed' | 'poison' | 'invincible';

/** The types that spawn on the map and give a timed effect. */
export type MapPotionType = 'speed' | 'poison' | 'invincible';

/**
 * Timed states shown on a player. 'speed', 'poison' and 'invincible' come from
 * the potion of that name ('poison': their attacks poison); 'poisoned' is the
 * victim of such an attack.
 */
export const EFFECT_NAMES = ['speed', 'poison', 'invincible', 'poisoned'] as const;
export type EffectName = (typeof EFFECT_NAMES)[number];

/** Coming within this distance of a box takes it: it flies to the player like to a magnet. */
export const POTION_PICKUP_RADIUS = 8;
/** How long that flight takes. Only for show: the box counts as taken when it starts. */
export const POTION_PULL_MS = 200;
/** Boxes float this high above the ground. */
export const POTION_FLOAT_HEIGHT = 2.2;

// ── Kill drops ──
/** Health in one health box (unless the box says otherwise: see PotionBox.amount). */
export const HEAL_AMOUNT = 25;
/** How many health boxes drop by the victim's level. */
export const DROPS_PER_DEATH = { 1: 2, 2: 3, 3: 5 } as const;
/** An uncollected drop vanishes after this long. */
export const DROP_LIFETIME_MS = 20_000;
/** Drops land this far (min to max) from where the player died. */
export const DROP_SCATTER_MIN = 1.5;
export const DROP_SCATTER_MAX = 4.5;

// ── Stomper stacks ──
// Only stompers can go past 100 health (a health box always adds its full
// amount to them). Their direct hits are close range, so they take many.
/** On death this share of the highest stack they had (peak health minus 100) spills as boxes. The rest leaves the match, so health stays scarce. */
export const STACK_SPILL_SHARE = 0.25;
/** The spill comes in at most this many boxes, together worth exactly the spill. */
export const STACK_SPILL_MAX_BOXES = 8;
/** Spilled boxes scatter wider than a normal drop. */
export const SPILL_SCATTER_MIN = 3;
export const SPILL_SCATTER_MAX = 12;

/** The health boxes a stack of `peakHealth` spills, as the amount in each. Empty when nothing spills. */
export function spillAmounts(peakHealth: number): number[] {
  const spill = Math.floor(Math.max(0, peakHealth - 100) * STACK_SPILL_SHARE);
  if (spill <= 0) return [];
  const count = Math.min(STACK_SPILL_MAX_BOXES, Math.ceil(spill / HEAL_AMOUNT));
  const each = Math.floor(spill / count);
  const extra = spill - each * count; // spread over the first boxes
  return Array.from({ length: count }, (_, i) => each + (i < extra ? 1 : 0));
}

// ── Map potions ──
/** How many of each are on the map at once. */
export const MAP_POTION_COUNT: Record<MapPotionType, number> = { speed: 3, poison: 2, invincible: 1 };
/** After a pickup, another of that type appears somewhere else this long after. */
export const MAP_POTION_RESPAWN_MS: Record<MapPotionType, number> = { speed: 30_000, poison: 45_000, invincible: 90_000 };
/** Types missing when the match starts appear this long after it. */
export const MAP_POTION_FIRST_SPAWN_MS: Partial<Record<MapPotionType, number>> = { invincible: 90_000 };

// ── Effects ──
export const EFFECT_DURATION_MS: Record<MapPotionType, number> = { speed: 10_000, poison: 10_000, invincible: 10_000 };
export const SPEED_MULTIPLIER = 1.4;
/** Poison in a victim: POISON_DAMAGE every POISON_TICK_MS for POISON_DURATION_MS. Another hit restarts it. */
export const POISON_DURATION_MS = 5_000;
export const POISON_TICK_MS = 1_000;
export const POISON_DAMAGE = 4;

export const POTION_COLOR: Record<PotionType, string> = {
  heal: '#3dff7a',
  speed: '#ffdd00',
  poison: '#b44dff',
  invincible: '#ff3d2e',
};

export const EFFECT_COLOR: Record<EffectName, string> = {
  speed: POTION_COLOR.speed,
  poison: POTION_COLOR.poison,
  invincible: POTION_COLOR.invincible,
  poisoned: POTION_COLOR.poison,
};

export const EFFECT_LABEL: Record<EffectName, string> = {
  speed: 'Speed',
  poison: 'Poison attacks',
  invincible: 'Invincible',
  poisoned: 'Poisoned',
};

export interface PotionBox {
  id: string;
  type: PotionType;
  x: number;
  y: number;
  z: number;
  /** Health in a heal box that is not worth HEAL_AMOUNT (a stomper's spill). */
  amount?: number;
}
