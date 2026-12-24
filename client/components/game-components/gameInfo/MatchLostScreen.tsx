"use client";

import { useEffect, useState } from "react";
import { Backdrop } from "@/components/menu/Frame";
import { BAR, PANEL, PRIMARY } from "@/components/menu/theme";
import type { MatchLost } from "@/hooks/useMatchLost";

const REDIRECT_SECONDS = 5;

/** Says why there is no match here, then (mostly) goes back to the lobby by itself. */
export default function MatchLostScreen({ lost, onExit }: { lost: MatchLost; onExit: () => void }) {
  const [seconds, setSeconds] = useState(REDIRECT_SECONDS);

  useEffect(() => {
    if (lost.stay) return;
    if (seconds <= 0) {
      onExit();
      return;
    }
    const timer = setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds, onExit, lost.stay]);

  return (
    <div className="fixed inset-0 flex flex-col items-center gap-3 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] font-sans text-white sm:pb-[max(1.875rem,env(safe-area-inset-bottom))] sm:short:pb-2">
      <Backdrop />
      <div className="relative m-auto max-w-sm">
        <div role="alert" className={`${PANEL} px-6 py-6 text-center`}>
          <h1 className="font-display text-2xl font-medium">{lost.title}</h1>
          <p className="mt-2 text-sm text-neutral-300">{lost.detail}</p>
        </div>
        {!lost.stay && (
          <p className="mt-4 text-center text-sm tabular-nums text-neutral-300">
            Returning to the lobby{seconds > 0 ? ` in ${seconds}…` : "…"}
          </p>
        )}
      </div>
      <div className={`${BAR} relative`}>
        <button type="button" autoFocus onClick={onExit} className={`${PRIMARY} flex-1 sm:w-72 sm:flex-none`}>
          Back to lobby
        </button>
      </div>
    </div>
  );
}
