import { create } from "zustand";
import * as api from "@/lib/accounts";
import socket from "@/lib/socket";
import { usePlayerStore } from "./usePlayerStore";

interface AccountStore {
  /** The logged-in account, or null for a guest. */
  account: api.Account | null;
  /** Pick up a saved session after a page load. */
  restore: () => Promise<void>;
  /** Sign up or log in; throws AccountError with a message to show. */
  enter: (mode: "signup" | "login", username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const guestName = () => `Guest_${Math.random().toString(36).slice(2, 8)}`;

export const useAccountStore = create<AccountStore>((set, get) => ({
  account: null,

  restore: async () => {
    const token = api.getSessionToken();
    if (!token || get().account) return;
    try {
      const { account } = await api.fetchMe();
      if (api.getSessionToken() !== token) return; // logged in or out meanwhile
      set({ account });
      usePlayerStore.getState().setUsername(account.username);
    } catch (err) {
      // Forget the session only if the server says it's over, not when offline.
      if (err instanceof api.AccountError && err.status === 401 && api.getSessionToken() === token) {
        api.setSessionToken(null);
      }
    }
  },

  enter: async (mode, username, password) => {
    const { token, account } = await api[mode](username, password);
    api.setSessionToken(token);
    // The token is sent when the socket connects, so drop any older connection.
    socket.disconnect();
    set({ account });
    usePlayerStore.getState().setUsername(account.username);
  },

  logout: async () => {
    // Best effort: offline, this browser still forgets the session.
    await api.logout().catch(() => {});
    api.setSessionToken(null);
    socket.disconnect();
    set({ account: null });
    usePlayerStore.getState().setUsername(guestName());
  },
}));
