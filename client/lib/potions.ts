// Potion flasks on the map and everyone's active potion effects, from the
// server's potion events. Frame loops read with getState(); no re-renders there.
import { create } from 'zustand';

import { HASTE_MULTIPLIER, type PotionSpot, type PotionType } from '../../shared/potions';

export type EffectName = 'haste' | 'volatile';

interface PotionsState {
  spots: PotionSpot[];
  /** Local-clock ms when each player's effect ends. */
  effects: Record<string, Partial<Record<EffectName, number>>>;
  setSpots: (spots: PotionSpot[]) => void;
  setAvailable: (spotId: number, available: boolean) => void;
  setEffect: (id: string, effect: EffectName, durationMs: number) => void;
}

export const usePotionsStore = create<PotionsState>((set) => ({
  spots: [],
  effects: {},
  setSpots: (spots) => set({ spots }),
  setAvailable: (spotId, available) =>
    set((s) => ({ spots: s.spots.map((p) => (p.id === spotId ? { ...p, available } : p)) })),
  setEffect: (id, effect, durationMs) =>
    set((s) => ({
      effects: { ...s.effects, [id]: { ...s.effects[id], [effect]: durationMs > 0 ? Date.now() + durationMs : 0 } },
    })),
}));

export const hasEffect = (id: string, effect: EffectName): boolean =>
  (usePotionsStore.getState().effects[id]?.[effect] ?? 0) > Date.now();

/** The local player's movement speed multiplier from potions. */
export const potionSpeedMultiplier = (id: string): number => (hasEffect(id, 'haste') ? HASTE_MULTIPLIER : 1);

export type { PotionType };
