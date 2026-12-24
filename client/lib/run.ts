// The run this browser is in, so that a dropped connection, a refresh or a
// reopened tab can carry on with it. The server decides whether it still can.
import { requestFindMatch } from "@/lib/tutorial/progress";
import socket from "@/lib/socket";

const KEY = "vynix.run";

interface Run {
  roomId: string;
  /**
   * Proves that the run is ours. Secret, unlike the playerId, and only for
   * guests: an account's run is found by its login.
   */
  resumeToken?: string;
  /** Which run of the server it is on: a restarted one has forgotten it. */
  boot?: string;
  /** A player-made room can't be replaced by just any other arena. */
  custom?: boolean;
}

// Kept in memory too: where storage is blocked (inside a frame, say) a dropped
// connection can still recover, only a refresh can't.
let run: Run | null | undefined;

export function currentRun(): Run | null {
  if (run === undefined) {
    try {
      run = JSON.parse(localStorage.getItem(KEY) ?? "null") as Run | null;
    } catch {
      run = null;
    }
  }
  return run;
}

function save(next: Run | null) {
  run = next;
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    // The copy in memory still applies.
  }
}

/** From 'roomAssigned'. The token comes only the first time, so a missing one keeps what we have. */
export function rememberRun({ roomId, resumeToken, boot, room }: { roomId: string; resumeToken?: string; boot?: string; room?: unknown }) {
  const before = currentRun();
  const same = before?.roomId === roomId && before.boot === boot;
  save({ roomId, boot, custom: !!room, resumeToken: resumeToken ?? (same ? before?.resumeToken : undefined) });
}

/** What to send with every request to enter an arena. Read afresh: another tab may have started a newer run. */
export function resumeToken(): string | undefined {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "null") as Run | null;
    if (stored) return stored.resumeToken;
  } catch {
    // Blocked: only this tab's.
  }
  return currentRun()?.resumeToken;
}

/** It is over: there is nothing to return to. Leaves alone a newer run that another tab has started since. */
export function forgetRun() {
  const mine = currentRun();
  run = null;
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? "null") as Run | null;
    if (mine && stored?.resumeToken === mine.resumeToken) localStorage.removeItem(KEY);
  } catch {
    // Nothing stored.
  }
}

/** A newer tab plays it now. The run and its token are that tab's to keep. */
export function handOverRun() {
  run = null;
}

let pendingLeave: ReturnType<typeof setTimeout> | null = null;

/** Leaves the arena for good, the same as pressing Leave. */
export function leaveRun() {
  cancelLeave();
  if (!currentRun()) return;
  forgetRun();
  // Offline the server can't be told; the run then ends by itself in a minute.
  if (socket.connected) socket.emit("rooms:leave", {});
}

/**
 * Leaves in a moment, unless called off: React's development mode unmounts and
 * remounts the match page once as it opens, and that must not count.
 */
export function leaveRunSoon() {
  cancelLeave();
  pendingLeave = setTimeout(leaveRun, 100);
}

export function cancelLeave() {
  if (pendingLeave) clearTimeout(pendingLeave);
  pendingLeave = null;
}

/** Before entering another arena: a leave still on its way must not take us out of that one. */
export function flushLeave() {
  if (pendingLeave) leaveRun();
}

/** The server restarted: the lobby looks for a new arena by itself. */
export const findAnotherArena = requestFindMatch;
