// Who is healing and who is king, from the server's roomwide 'playerRegen' and
// 'kingChanged' events. Frame loops read with getState(); components use hooks.
import { create } from 'zustand';

interface StatusState {
  /** Ids of players whose health is regenerating right now. */
  healing: Record<string, true>;
  kingId: string | null;
  setHealing: (id: string, on: boolean) => void;
  setKing: (id: string | null) => void;
  reset: () => void;
}

export const useStatusStore = create<StatusState>((set) => ({
  healing: {},
  kingId: null,
  setHealing: (id, on) =>
    set((s) => {
      if (!!s.healing[id] === on) return s;
      const healing = { ...s.healing };
      if (on) healing[id] = true;
      else delete healing[id];
      return { healing };
    }),
  setKing: (kingId) => set({ kingId }),
  reset: () => set({ healing: {}, kingId: null }),
}));
