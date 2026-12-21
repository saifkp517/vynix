// Damage numbers rising from poisoned players, one per poison tick.
import { create } from 'zustand';

export const POISON_NUMBER_MS = 1200;

interface PoisonNumber {
  key: number;
  playerId: string;
  damage: number;
  at: number;
}

let nextKey = 1;

export const usePoisonNumbers = create<{ numbers: PoisonNumber[] }>(() => ({ numbers: [] }));

export function addPoisonNumber(playerId: string, damage: number): void {
  const key = nextKey++;
  usePoisonNumbers.setState((s) => ({ numbers: [...s.numbers, { key, playerId, damage, at: performance.now() }] }));
  setTimeout(() => {
    usePoisonNumbers.setState((s) => ({ numbers: s.numbers.filter((n) => n.key !== key) }));
  }, POISON_NUMBER_MS);
}

export const resetPoisonNumbers = () => usePoisonNumbers.setState({ numbers: [] });
