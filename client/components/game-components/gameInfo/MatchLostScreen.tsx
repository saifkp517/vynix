"use client";

import { useEffect, useState } from "react";
import type { MatchLost } from "@/hooks/useMatchLost";

const REDIRECT_SECONDS = 5;

/** Says why there is no match here, then goes back to the lobby by itself. */
export default function MatchLostScreen({ lost, onExit }: { lost: MatchLost; onExit: () => void }) {
  const [seconds, setSeconds] = useState(REDIRECT_SECONDS);

  useEffect(() => {
    if (seconds <= 0) {
      onExit();
      return;
    }
    const timer = setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds, onExit]);

  return (
    <div className="flex h-[100svh] w-full items-center justify-center bg-neutral-950 px-6 text-center">
      <div className="max-w-sm">
        <div role="alert">
          <h1 className="font-display text-2xl font-medium text-white">{lost.title}</h1>
          <p className="mt-2 text-sm text-neutral-300">{lost.detail}</p>
        </div>
        <p className="mt-6 text-sm tabular-nums text-neutral-400">
          Returning to the lobby{seconds > 0 ? ` in ${seconds}…` : "…"}
        </p>
        <button
          type="button"
          autoFocus
          onClick={onExit}
          className="mt-4 rounded-full bg-gradient-to-r from-emerald-400 to-teal-300 px-6 py-3 font-display text-sm font-semibold text-emerald-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          Back to lobby
        </button>
      </div>
    </div>
  );
}
