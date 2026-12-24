// Who is healing, who has just spawned and can't be hurt, and who is king, from the
// server's roomwide 'playerRegen', 'spawnShield' and 'kingChanged' events. Frame loops read with getState(); components use hooks.
import { create } from 'zustand';

interface StatusState {
  /** Ids of players whose health is regenerating right now. */
  healing: Record<string, true>;
  /** Ids of players under their spawn shield. */
  shielded: Record<string, true>;
  kingId: string | null;
  setHealing: (id: string, on: boolean) => void;
  setShielded: (id: string, on: boolean) => void;
  setKing: (id: string | null) => void;
  reset: () => void;
}

/** `ids` with `id` in or out of it; the same object if that changes nothing. */
function put(ids: Record<string, true>, id: string, on: boolean): Record<string, true> {
  if (!!ids[id] === on) return ids;
  const { [id]: _, ...rest } = ids;
  return on ? { ...rest, [id]: true } : rest;
}

export const useStatusStore = create<StatusState>((set) => ({
  healing: {},
  shielded: {},
  kingId: null,
  setHealing: (id, on) => set((s) => ({ healing: put(s.healing, id, on) })),
  setShielded: (id, on) => set((s) => ({ shielded: put(s.shielded, id, on) })),
  setKing: (kingId) => set({ kingId }),
  reset: () => set({ healing: {}, shielded: {}, kingId: null }),
}));
