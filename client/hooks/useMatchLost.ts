import { useEffect, useState } from "react";
import socket from "@/lib/socket";
import { lobbyRequest } from "@/lib/lobby";
import { stopAllSounds } from "@/lib/sound";

export interface MatchLost {
  title: string;
  detail: string;
}

const ENDED: MatchLost = { title: "This match has ended", detail: "Everyone left or time ran out." };
const LEFT: MatchLost = { title: "You’re no longer in this match", detail: "Refreshing or leaving the page takes you out." };
const DROPPED: MatchLost = { title: "Connection lost", detail: "You were taken out of the match." };
const RESTARTING: MatchLost = { title: "The server is restarting", detail: "Your result so far was saved. Try again in a minute." };

/**
 * Why the match page has no match to show, or null while all is well. The
 * server drops a player as soon as their socket goes, so a refresh, an old link
 * or a lost connection would otherwise leave them alone in an empty forest.
 */
export function useMatchLost(roomId: string): MatchLost | null {
  const [lost, setLost] = useState<MatchLost | null>(null);

  useEffect(() => {
    let live = true;
    const lose = (reason: MatchLost) => {
      if (!live) return;
      stopAllSounds();
      document.exitPointerLock?.(); // the exit button needs the mouse
      setLost((current) => current ?? reason);
      // Nothing left to play on this connection. Closing it now, not when the
      // page unmounts, means a new match started right after can't be cut off.
      socket.disconnect();
    };

    lobbyRequest<{ status: "in" | "running" | "ended" }>("match:status", { roomId })
      .then(({ status }) => {
        if (status !== "in") lose(status === "running" ? LEFT : ENDED);
      })
      .catch(() => {
        // Connected but no answer isn't proof we're out, so keep playing.
        if (!socket.connected) lose(DROPPED);
      });

    const onDisconnect = (reason: string) => {
      // Our own disconnects are game over and leaving the page.
      if (reason !== "io client disconnect") lose(DROPPED);
    };
    // Sent just before the server stops, so it comes before the disconnect.
    const onRestarting = () => lose(RESTARTING);
    socket.on("disconnect", onDisconnect);
    socket.on("serverRestarting", onRestarting);
    return () => {
      live = false;
      socket.off("disconnect", onDisconnect);
      socket.off("serverRestarting", onRestarting);
    };
  }, [roomId]);

  return lost;
}
