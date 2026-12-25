// Queue of "+100 Kill"-style popups for the local player ('scored' event), and
// how the client words what the server calls a kill's bonuses.
import { create } from "zustand";
import type { KillMethod } from "@/components/ui";
import { styleTier, type KillBonus, type ScoreReason } from "../../shared/scoring";

export const SCORE_TEXT: Record<ScoreReason, string> = {
  kill: "Kill",
  assist: "Assist",
  kingslayer: "Kingslayer",
  level3: "Level 3 kill",
  directHit: "Direct hit",
  groundPounder: "Grounded",
  skyDrop: "Sky drop",
  meteor: "Meteor",
  earthshatter: "Earthshatter",
};

/** What made the kill. Unknown for a fireball's splash and poison, which earn no style. */
export function killMethod(bonuses: readonly KillBonus[] = []): KillMethod | undefined {
  if (bonuses.includes("directHit")) return "fireball";
  return bonuses.some((b) => styleTier(b) > 0) ? "slam" : undefined;
}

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
