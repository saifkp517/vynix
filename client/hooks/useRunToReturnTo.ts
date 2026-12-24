import { useEffect, useState } from "react";
import { useAccountStore } from "@/hooks/useAccountStore";
import { lobbyRequest } from "@/lib/lobby";
import { forgetRun, resumeToken } from "@/lib/run";

/** Room number of the arena we dropped out of, or play in another tab, while the lobby may offer to go back there. */
export function useRunToReturnTo(ask: boolean): string | null {
  const [roomId, setRoomId] = useState<string | null>(null);
  const accountId = useAccountStore((s) => s.account?.id);

  useEffect(() => {
    setRoomId(null);
    const token = resumeToken();
    if (!ask || (!token && !accountId)) return;
    let live = true;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    lobbyRequest<{ visit: { roomId: string; endsInMs?: number } | null }>("arena:current", { resumeToken: token })
      .then(({ visit }) => {
        if (!live) return;
        if (!visit) {
          if (token) forgetRun();
          return;
        }
        setRoomId(visit.roomId);
        if (visit.endsInMs !== undefined) expiry = setTimeout(() => setRoomId(null), visit.endsInMs);
      })
      .catch(() => {}); // Find Match says so if the server can't be reached
    return () => {
      live = false;
      clearTimeout(expiry);
    };
  }, [ask, accountId]);

  return roomId;
}
