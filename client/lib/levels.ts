// Streak levels (1-3) of everyone in the match, from the server's
// 'playerLevel' events. Read with useLevel() in React, or levelOf() in frame
// loops (no re-render).
import { create } from 'zustand';

import type { StreakLevel } from '../../shared/levels';

export interface LevelAnnouncement {
  text: string;
  level: StreakLevel;
  at: number;
}

interface LevelsState {
  levels: Record<string, StreakLevel>;
  /** Latest level-up worth announcing (anyone reaching 3, or us reaching 2). */
  announcement: LevelAnnouncement | null;
  announce: (a: LevelAnnouncement) => void;
  setLevel: (id: string, level: StreakLevel) => void;
  reset: () => void;
}

export const useLevelsStore = create<LevelsState>((set) => ({
  levels: {},
  announcement: null,
  announce: (announcement) => set({ announcement }),
  setLevel: (id, level) => set((s) => ({ levels: { ...s.levels, [id]: level } })),
  reset: () => set({ levels: {}, announcement: null }),
}));

export const levelOf = (id: string): StreakLevel => useLevelsStore.getState().levels[id] ?? 1;
export const useLevel = (id: string): StreakLevel => useLevelsStore((s) => s.levels[id] ?? 1);
