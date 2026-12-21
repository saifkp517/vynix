// Potions: boxes hovering over the ground. Health and mana boxes drop when a
// player dies; speed, poison and invincibility appear rarely on the map and
// their effects last a while. Rolling into a box takes it. Shared by the server
// (rules) and the client (looks).
//
// Self-contained (no imports), like shared/fireball.ts.

export type PotionType = 'heal' | 'mana' | 'speed' | 'poison' | 'invincible';

/** The types that spawn on the map and give a timed effect. */
export type MapPotionType = 'speed' | 'poison' | 'invincible';

/**
 * Timed states shown on a player. 'speed', 'poison' and 'invincible' come from
 * the potion of that name ('poison': their attacks poison); 'poisoned' is the
 * victim of such an attack.
 */
export const EFFECT_NAMES = ['speed', 'poison', 'invincible', 'poisoned'] as const;
export type EffectName = (typeof EFFECT_NAMES)[number];

/** Rolling within this distance of a box takes it. */
export const POTION_PICKUP_RADIUS = 3;
/** Boxes float this high above the ground. */
export const POTION_FLOAT_HEIGHT = 2.2;

// ── Kill drops ──
/** Health in one health box. */
export const HEAL_AMOUNT = 10;
/** Mana in one mana box. */
export const MANA_POTION_AMOUNT = 10;
/** How many health boxes, and as many mana boxes, drop by the victim's level. */
export const DROPS_PER_DEATH = { 1: 2, 2: 3, 3: 5 } as const;
/** An uncollected drop vanishes after this long. */
export const DROP_LIFETIME_MS = 20_000;
/** Drops land this far (min to max) from where the player died. */
export const DROP_SCATTER_MIN = 1.5;
export const DROP_SCATTER_MAX = 4.5;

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
  mana: '#3b82f6',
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
}
