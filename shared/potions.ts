// Potions: flasks that sit at fixed spots on the map and refill after being
// drunk. Rolling over one drinks it. Shared by the server (rules) and the
// client (looks).
//
// Self-contained (no imports), like shared/fireball.ts.

// Only heal and mana spawn; haste and volatile are kept for the effect code but never placed.
export type PotionType = 'heal' | 'mana' | 'haste' | 'volatile';

/** Spots per room, and how the types are dealt out among them (repeats in order). */
export const POTION_SPOT_COUNT = 0;
export const POTION_TYPES: PotionType[] = ['heal', 'mana'];
/** A drunk spot refills this long after. */
export const POTION_RESPAWN_MS = 30_000;
/** Rolling within this distance of a flask drinks it. */
export const POTION_PICKUP_RADIUS = 3;
/** Flasks float this high above the ground. */
export const POTION_FLOAT_HEIGHT = 2.2;

/** Healing draught: instant health. */
export const HEAL_AMOUNT = 50;
/** Mana flask: instant mana. */
export const MANA_POTION_AMOUNT = 50;
/** Haste elixir: speed multiplier and duration. */
export const HASTE_MULTIPLIER = 1.4;
export const HASTE_DURATION_MS = 8_000;
/** Volatile flask: if you die while it's active, you explode (damage and knockback around you). */
export const VOLATILE_DURATION_MS = 20_000;
/** The volatile death blast is this many times a fireball's radius, and shields don't stop it. */
export const VOLATILE_BLAST_SCALE = 3;
/** ...and does this many times a fireball's damage. */
export const VOLATILE_DAMAGE_SCALE = 2;

export const POTION_COLOR: Record<PotionType, string> = {
  heal: '#3dff7a',
  mana: '#3b82f6',
  haste: '#3db8ff',
  volatile: '#ff3d2e',
};

export interface PotionSpot {
  id: number;
  type: PotionType;
  x: number;
  y: number;
  z: number;
  /** False while drunk and waiting to refill. */
  available: boolean;
}
