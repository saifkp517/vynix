// The local player's mana (rules in shared/mana.ts), as last told by the
// server's 'manaChanged' (only we are told our own). Casting takes
// mana off locally the moment they happen, so the HUD and gating don't wait
// for the round trip; the server's next number corrects any drift.
// Frame loops read with getState(); HUD pieces use hooks.
import { create } from 'zustand';

import { FIREBALL_MANA_COST, MANA_MAX } from '../../shared/mana';

interface ManaState {
  mana: number;
  set: (mana: number) => void;
  spend: (amount: number) => void;
  reset: () => void;
}

export const useManaStore = create<ManaState>((set) => ({
  mana: MANA_MAX,
  set: (mana) => set({ mana }),
  spend: (amount) => set((s) => ({ mana: Math.max(0, s.mana - amount) })),
  reset: () => set({ mana: MANA_MAX }),
}));

export const hasMana = (cost: number): boolean => useManaStore.getState().mana >= cost;
export const canAffordFireball = () => hasMana(FIREBALL_MANA_COST);
export const spendMana = (amount: number) => useManaStore.getState().spend(amount);

/** For HUD pieces: false while we can't cast (out of mana). Re-renders when that flips. */
export function useCanFire(): boolean {
  return useManaStore((s) => s.mana >= FIREBALL_MANA_COST);
}
