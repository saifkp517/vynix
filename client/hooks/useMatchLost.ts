import { useEffect, useState } from "react";
import { visitEnded, visitStarted } from "@/lib/analytics";
import { setArenaLive } from "@/lib/arenaEmit";
import { currentRun, forgetRun, handOverRun, resumeToken } from "@/lib/run";
import socket from "@/lib/socket";
import { stopAllSounds } from "@/lib/sound";

export interface MatchLost {
  title: string;
  detail: string;
  /** Don't go back to the lobby by itself: the player is looking at something else. */
  stay?: boolean;
}

export interface Connection {
  /** We are in the arena and have been told everything about it. */
  entered: boolean;
  /** Was in, dropped out, trying to get back. */
  reconnecting: boolean;
  /** No way back, and why. */
  lost: MatchLost | null;
  /** The server restarted, so a new arena is as good as the old one. */
  findAnother: boolean;
}

const ENDED: MatchLost = { title: "This run is over", detail: "You were away for more than a minute." };
const REPLACED: MatchLost = { title: "Playing in another tab", detail: "You entered an arena in a newer tab or window, which took over from this one.", stay: true };
const RESTARTED: MatchLost = { title: "The server restarted", detail: "Your score was saved." };

/** The server took us out, and says why. */
const removedFor = (detail: string): MatchLost => ({ title: "Taken out of the room", detail, stay: true });

const ANSWER_MS = 6000;
const RETRY_MS = 1000;

/**
 * Gets this page into its arena, and back in after every lost connection, for
 * as long as the server says there is something to return to (about a minute).
 */
export function useMatchLost(roomId: string): Connection {
  const [state, setState] = useState<Connection>({ entered: false, reconnecting: false, lost: null, findAnother: false });

  useEffect(() => {
    let live = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // Nothing we do counts until the server has told us where we stand.
    setArenaLive(false);

    const lose = (lost: MatchLost, findAnother = false) => {
      if (!live) return;
      live = false;
      visitEnded("lost");
      clearTimeout(retry);
      setArenaLive(false);
      stopAllSounds();
      document.exitPointerLock?.(); // the exit button needs the mouse
      setState({ entered: false, reconnecting: false, lost, findAnother });
    };

    // Asked on opening the page and after each reconnect. Everything about the
    // arena comes before the answer (useArenaSocket listens).
    const enter = async () => {
      clearTimeout(retry);
      let reply: { status: "in" | "over"; boot: string };
      try {
        reply = await socket.timeout(ANSWER_MS).emitWithAck("arena:resume", { roomId, resumeToken: resumeToken() });
      } catch {
        // No answer: if the connection is gone, 'connect' brings us back here.
        if (live && socket.connected) retry = setTimeout(enter, RETRY_MS);
        return;
      }
      if (!live) return;
      if (reply.status === "in") {
        visitStarted(roomId);
        setState({ entered: true, reconnecting: false, lost: null, findAnother: false });
        return;
      }
      const run = currentRun();
      const restarted = run?.roomId === roomId && !!run.boot && run.boot !== reply.boot;
      if (run?.roomId === roomId) forgetRun();
      lose(restarted ? RESTARTED : ENDED, restarted && !run?.custom);
    };

    const onDisconnect = (reason: string) => {
      if (!live) return;
      setArenaLive(false);
      stopAllSounds();
      document.exitPointerLock?.(); // for the Leave button
      setState((s) => ({ ...s, reconnecting: true }));
      // socket.io retries by itself, except after these two.
      if (reason === "io server disconnect" || reason === "io client disconnect") {
        retry = setTimeout(() => socket.connect(), RETRY_MS);
      }
    };
    const onReplaced = () => {
      handOverRun();
      lose(REPLACED);
      // The newer tab has it now. Coming back by ourselves would take it over again.
      socket.disconnect();
    };

    const onRemoved = ({ message }: { message: string }) => {
      forgetRun();
      lose(removedFor(message));
    };

    const onPageHide = () => visitEnded("page closed");

    window.addEventListener("pagehide", onPageHide);
    socket.on("connect", enter);
    socket.on("disconnect", onDisconnect);
    socket.on("replaced", onReplaced);
    socket.on("removed", onRemoved);
    if (socket.connected) void enter();
    else socket.connect();
    return () => {
      live = false;
      visitEnded("left");
      window.removeEventListener("pagehide", onPageHide);
      clearTimeout(retry);
      setArenaLive(true);
      socket.off("connect", enter);
      socket.off("disconnect", onDisconnect);
      socket.off("replaced", onReplaced);
      socket.off("removed", onRemoved);
    };
  }, [roomId]);

  return state;
}
