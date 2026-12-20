// Queue of "+100 KILL"-style popups for the local player ('scored' event).
import { create } from "zustand";
import type { ScoreReason } from "../../shared/scoring";

export interface ScorePopup {
  id: number;
  reason: ScoreReason;
  at: number;
}

let nextId = 1;

export const useScorePopups = create<{
  popups: ScorePopup[];
  push: (reasons: ScoreReason[]) => void;
  prune: (maxAgeMs: number) => void;
}>((set) => ({
  popups: [],
  push: (reasons) =>
    set((s) => ({
      popups: [...s.popups, ...reasons.map((reason) => ({ id: nextId++, reason, at: Date.now() }))].slice(-6),
    })),
  prune: (maxAgeMs) => set((s) => ({ popups: s.popups.filter((p) => Date.now() - p.at < maxAgeMs) })),
}));
