"use client";

// A quick match filling up.

import { useState } from "react";
import { Loader2 } from "lucide-react";

import { Screen } from "@/components/menu/Frame";
import { PANEL, PRIMARY, SECONDARY } from "@/components/menu/theme";
import { usePlayerStore } from "@/hooks/usePlayerStore";
import { PlayerSlot, type SlotPlayer } from "./PlayerSlot";
import { LOBBY_TIPS } from "./tips";

export function SearchingScreen({
  players,
  matchSize,
  status,
  onCancel,
}: {
  players: SlotPlayer[];
  matchSize: number;
  status: string;
  onCancel: () => void;
}) {
  const me = usePlayerStore((s) => s.playerId);
  const filled = Math.min(players.length, matchSize);
  const full = filled >= matchSize;
  const [tip] = useState(() => LOBBY_TIPS[Math.floor(Math.random() * LOBBY_TIPS.length)]);
  const latest = players[players.length - 1];

  return (
    <Screen
      title="Lobby"
      bar={
        <>
          <button type="button" onClick={onCancel} disabled={full} className={SECONDARY}>
            Cancel
          </button>
          <button type="button" disabled className={`${PRIMARY} flex-1 sm:w-80 sm:flex-none sm:short:w-64`}>
            <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
            {full ? "Launching…" : "Finding players"}
          </button>
        </>
      }
    >
      <div className="m-auto flex w-full max-w-xl flex-col items-center gap-4 short:gap-2">
        <div className="text-center">
          <h2 className="font-display text-3xl font-medium short:text-xl">
            {full ? <span className="text-emerald-300">{status}</span> : "Waiting for players"}
          </h2>
          <p className="mt-1 text-sm tabular-nums text-neutral-300">
            {filled}/{matchSize}
          </p>
        </div>
        <div className={`${PANEL} w-full p-3 short:p-2`}>
          <ul className="grid grid-cols-5 gap-1.5 sm:gap-2.5">
            {Array.from({ length: matchSize }, (_, i) => (
              <PlayerSlot key={i} player={players[i]} you={!!players[i] && players[i].playerId === me} />
            ))}
          </ul>
        </div>
        <p aria-live="polite" className="min-h-4 text-xs text-neutral-300">
          {latest && <><span className="font-medium text-white">{latest.username}</span> joined the room</>}
        </p>
        <p className="max-w-sm text-center text-xs text-neutral-400">Tip: {tip}</p>
      </div>
    </Screen>
  );
}
