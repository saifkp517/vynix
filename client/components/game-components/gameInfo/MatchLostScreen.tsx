"use client";

import { useEffect, useState } from "react";

import { Backdrop } from "@/components/menu/Frame";
import { Button, Panel } from "@/components/ui";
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
    <div className="fixed inset-0 flex items-center justify-center p-3">
      <Backdrop />
      <Panel className="relative w-full max-w-sm p-5">
        <div role="alert">
          <h1 className="font-game text-2xl leading-tight">{lost.title}</h1>
          <p className="mt-2 text-moon-mute">{lost.detail}</p>
        </div>
        <Button autoFocus onClick={onExit} className="mt-4 w-full">
          Back to lobby
        </Button>
        {!lost.stay && (
          <p className="mt-3 text-center text-xs text-moon-mute tabular-nums">
            Returning to the lobby{seconds > 0 ? ` in ${seconds}…` : "…"}
          </p>
        )}
      </Panel>
    </div>
  );
}
