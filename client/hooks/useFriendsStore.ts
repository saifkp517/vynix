import { useEffect } from "react";
import { create } from "zustand";
import socket from "@/lib/socket";
import { lobbyRequest, type Friend, type Person } from "@/lib/lobby";
import { useAccountStore } from "./useAccountStore";

interface FriendLists {
  friends: Friend[];
  incoming: Person[];
  outgoing: Person[];
}

interface FriendsStore extends FriendLists {
  loaded: boolean;
  refresh: () => Promise<void>;
  clear: () => void;
}

const EMPTY = { friends: [], incoming: [], outgoing: [], loaded: false };

export const useFriendsStore = create<FriendsStore>((set) => ({
  ...EMPTY,
  refresh: async () => {
    try {
      const lists = await lobbyRequest<FriendLists>("friends:list");
      if (useAccountStore.getState().account) set({ ...lists, loaded: true });
    } catch {
      // Keep showing the last list; the next change or reconnect refreshes it.
    }
  },
  clear: () => set(EMPTY),
}));

/**
 * Keeps a logged-in player connected while they're in the lobby, so friends see
 * them online and the friends list stays current. Guests connect only when needed.
 */
export function useLobbyConnection() {
  const accountId = useAccountStore((s) => s.account?.id);

  useEffect(() => {
    if (!accountId) return;
    const { refresh, clear } = useFriendsStore.getState();
    const onChange = () => void refresh();
    // The match page closes the socket just after we return to the lobby, and
    // socket.io doesn't reconnect by itself after a deliberate disconnect.
    const onDisconnect = (reason: string) => {
      if (reason === "io client disconnect") {
        setTimeout(() => {
          if (useAccountStore.getState().account?.id === accountId) socket.connect();
        }, 0);
      }
    };

    socket.on("connect", onChange);
    socket.on("friends:changed", onChange);
    socket.on("disconnect", onDisconnect);
    if (socket.connected) onChange();
    else socket.connect();

    return () => {
      socket.off("connect", onChange);
      socket.off("friends:changed", onChange);
      socket.off("disconnect", onDisconnect);
      clear();
    };
  }, [accountId]);
}
