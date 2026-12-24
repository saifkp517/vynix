import { create } from "zustand";

import { isRoomMode, type RoomMode } from "../../shared/teams";

const MODE_KEY = "zentra.mode";

interface PlayerStore {
  /**
   * The local player's chosen callsign for this session's matches — the value
   * sent in `requestMatchmaking`. Defaults to a random Guest_
   * name set in page.tsx; `edited` latches once the player types their own so
   * the default stops overwriting it.
   */
  username: string;
  edited: boolean;
  /** Set the derived default — no-ops once the player has edited it. */
  setDerivedUsername: (username: string) => void;
  /** Set an explicit player-typed value and latch `edited`. */
  setUsername: (username: string) => void;

  /** What Find Match looks for. Remembered between visits. */
  mode: RoomMode;
  setMode: (mode: RoomMode) => void;
  /** Reads the remembered mode. Call in an effect: the server render can't know it. */
  restoreChoices: () => void;

  /**
   * Who we are inside a match (which player record is "me"): given by the
   * server on joining a room. Everyone in the room can see it. Empty outside one.
   */
  playerId: string;
  setPlayerId: (playerId: string) => void;
}

export const usePlayerStore = create<PlayerStore>((set) => ({
  username: "",
  edited: false,
  setDerivedUsername: (username) => set((s) => (s.edited ? s : { username })),
  setUsername: (username) => set({ username, edited: true }),

  mode: "ffa",
  setMode: (mode) => {
    set({ mode });
    try { localStorage.setItem(MODE_KEY, mode); } catch { /* storage blocked: just not remembered */ }
  },
  restoreChoices: () => {
    try {
      const mode = localStorage.getItem(MODE_KEY);
      if (isRoomMode(mode)) set({ mode });
    } catch { /* storage blocked */ }
  },

  playerId: "",
  setPlayerId: (playerId) => set({ playerId }),
}));
