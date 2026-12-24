// The local player's mana (rules in shared/mana.ts), as last told by the
// server's 'manaChanged' (only we are told our own). Casting takes
// mana off locally the moment they happen, so the HUD and gating don't wait
// for the round trip; the server's next number corrects any drift.
// Frame loops read with getState(); HUD pieces use hooks.
import { create } from 'zustand';

import { MANA_MAX, orbLevelOf, type OrbLevel } from '../../shared/mana';

interface ManaState {
  mana: number;
  /** Goes up each time a cast is refused for lack of mana; the HUD reacts to the change. */
  refused: number;
  set: (mana: number) => void;
  spend: (amount: number) => void;
  reset: () => void;
}

export const useManaStore = create<ManaState>((set) => ({
  mana: MANA_MAX,
  refused: 0,
  set: (mana) => set({ mana }),
  spend: (amount) => set((s) => ({ mana: Math.max(0, s.mana - amount) })),
  reset: () => set({ mana: MANA_MAX }),
}));

/** Whether there is mana for an attack that costs `cost`. */
export const canAfford = (cost: number): boolean => useManaStore.getState().mana >= cost;
/** 0 with the mana for `cost`, up to 1 with none. */
export const manaShortfall = (cost: number): number => Math.min(1, Math.max(0, 1 - useManaStore.getState().mana / cost));
export const spendMana = (amount: number) => useManaStore.getState().spend(amount);

// Other players' orb levels, from the server's 'orbLevel'. Only frame loops read them.
const orbLevels = new Map<string, OrbLevel>();
export const setOrbLevel = (id: string, level: OrbLevel) => void orbLevels.set(id, level);
export const orbLevelFor = (id: string): OrbLevel => orbLevels.get(id) ?? 3;
export const resetOrbLevels = () => orbLevels.clear();
/** Our own, from the mana we already know. */
export const myOrbLevel = (): OrbLevel => orbLevelOf(useManaStore.getState().mana);

/** Tells the player their click registered but there's no mana for it: HUD shake, plus a buzz on phones that can. */
export function signalNoMana() {
  useManaStore.setState((s) => ({ refused: s.refused + 1 }));
  navigator.vibrate?.(40);
}

/** For HUD pieces: false while there isn't mana for `cost`. Re-renders when that flips. */
export function useCanAfford(cost: number): boolean {
  return useManaStore((s) => s.mana >= cost);
}
