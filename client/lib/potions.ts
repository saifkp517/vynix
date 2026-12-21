// The potion boxes on the ground and everyone's active effects, from the
// server's potion events. Frame loops read with getState(); no re-renders there.
import { create } from 'zustand';

import { POTION_PULL_MS, SPEED_MULTIPLIER, type EffectName, type PotionBox } from '../../shared/potions';

interface PotionsState {
  boxes: PotionBox[];
  /** Local-clock ms when each player's effect ends. */
  effects: Record<string, Partial<Record<EffectName, number>>>;
  addBoxes: (boxes: PotionBox[]) => void;
  removeBoxes: (ids: string[]) => void;
  setEffect: (id: string, effect: EffectName, durationMs: number) => void;
}

export const usePotionsStore = create<PotionsState>((set) => ({
  boxes: [],
  effects: {},
  addBoxes: (boxes) =>
    set((s) => ({ boxes: [...s.boxes.filter((b) => !boxes.some((n) => n.id === b.id)), ...boxes] })),
  removeBoxes: (ids) => set((s) => ({ boxes: s.boxes.filter((b) => !ids.includes(b.id)) })),
  setEffect: (id, effect, durationMs) =>
    set((s) => ({
      effects: { ...s.effects, [id]: { ...s.effects[id], [effect]: durationMs > 0 ? Date.now() + durationMs : 0 } },
    })),
}));

/** Boxes just taken, on their way to whoever took them. */
interface PulledBox {
  box: PotionBox;
  playerId: string;
  at: number;
}
let pulled: PulledBox[] = [];

/** Takes a box off the ground and sends it flying to `playerId`. */
export function pullBox(id: string, playerId: string): void {
  const { boxes, removeBoxes } = usePotionsStore.getState();
  const box = boxes.find((b) => b.id === id);
  if (box) pulled.push({ box, playerId, at: performance.now() });
  removeBoxes([id]);
}

/** The boxes still in flight, and how far along each is (0 to 1). */
export function pulledBoxes(): { box: PotionBox; playerId: string; progress: number }[] {
  if (!pulled.length) return [];
  const now = performance.now();
  pulled = pulled.filter((p) => now - p.at < POTION_PULL_MS);
  return pulled.map(({ box, playerId, at }) => ({ box, playerId, progress: (now - at) / POTION_PULL_MS }));
}

export const hasEffect = (id: string, effect: EffectName): boolean =>
  (usePotionsStore.getState().effects[id]?.[effect] ?? 0) > Date.now();

/** The local player's movement speed multiplier from potions. */
export const potionSpeedMultiplier = (id: string): number => (hasEffect(id, 'speed') ? SPEED_MULTIPLIER : 1);
