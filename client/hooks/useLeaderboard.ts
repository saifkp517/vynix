import { useCallback, useEffect, useState } from "react";

import { useAccountStore } from "@/hooks/useAccountStore";
import { fetchLeaderboard } from "@/lib/accounts";
import type { Leaderboard } from "../../shared/leaderboard";

/** The server's own copy is this old at most. */
const REFRESH_MS = 30_000;

/** Today's leaderboard, kept fresh while it is on screen. */
export function useLeaderboard(mode: "ffa" | "teams") {
  const accountId = useAccountStore((s) => s.account?.id);
  const [board, setBoard] = useState<Leaderboard | null>(null);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    let current = true;
    const load = () =>
      fetchLeaderboard(mode).then(
        (b) => { if (current) { setBoard(b); setFailed(false); } },
        () => { if (current) setFailed(true); },
      );
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, REFRESH_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [mode, accountId, asked]);
  // Another mode's board, or someone else's place, must not linger.
  useEffect(() => setBoard(null), [mode, accountId]);

  return { board, failed, retry: useCallback(() => setAsked((n) => n + 1), []) };
}
