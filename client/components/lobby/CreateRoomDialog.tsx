"use client";

import { useState } from "react";
import { Globe, Loader2, Lock, Swords, Users } from "lucide-react";
import { errorText } from "@/lib/lobby";
import type { RoomMode } from "../../../shared/teams";
import { LobbyDialog, PRIMARY, RING } from "./LobbyDialog";

// Must match CUSTOM_DURATIONS_MIN in server/src/game/rooms/rooms.constants.ts.
const MINUTES = [5, 10, 15, 20];

const option = (selected: boolean) =>
  `rounded-xl border px-3 py-2.5 text-sm transition-colors ${RING} ${
    selected
      ? "border-emerald-400/60 bg-emerald-400/10 text-emerald-300"
      : "border-white/[0.12] text-neutral-300 hover:bg-white/[0.05]"
  }`;

export function CreateRoomDialog({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (minutes: number, visibility: "public" | "private", mode: RoomMode) => Promise<void>;
}) {
  const [minutes, setMinutes] = useState(10);
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [mode, setMode] = useState<RoomMode>("ffa");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      await onCreate(minutes, visibility, mode);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <LobbyDialog open={open} title="Create a room" onClose={onClose}>
      <div className="space-y-5">
        <div role="group" aria-label="Mode">
          <p className="mb-2 text-xs text-neutral-300">Mode</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" aria-pressed={mode === "ffa"} onClick={() => setMode("ffa")} className={option(mode === "ffa")}>
              <Swords className="mx-auto mb-1 h-4 w-4" />Free for all
            </button>
            <button type="button" aria-pressed={mode === "teams"} onClick={() => setMode("teams")} className={option(mode === "teams")}>
              <Users className="mx-auto mb-1 h-4 w-4" />Teams
            </button>
          </div>
        </div>

        <div role="group" aria-label="Match length">
          <p className="mb-2 text-xs text-neutral-300">Match length</p>
          <div className="grid grid-cols-4 gap-2">
            {MINUTES.map((m) => (
              <button key={m} type="button" aria-pressed={minutes === m} onClick={() => setMinutes(m)} className={option(minutes === m)}>
                {m} min
              </button>
            ))}
          </div>
        </div>

        <div role="group" aria-label="Who can join">
          <p className="mb-2 text-xs text-neutral-300">Who can join</p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" aria-pressed={visibility === "public"} onClick={() => setVisibility("public")} className={option(visibility === "public")}>
              <Globe className="mx-auto mb-1 h-4 w-4" />Public
            </button>
            <button type="button" aria-pressed={visibility === "private"} onClick={() => setVisibility("private")} className={option(visibility === "private")}>
              <Lock className="mx-auto mb-1 h-4 w-4" />Private
            </button>
          </div>
          <p className="mt-2 text-[11px] text-neutral-400">
            {visibility === "public"
              ? "Anyone can join from the public rooms list."
              : "Only your friends can join, from their friends list."}
          </p>
        </div>

        {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
        <button type="button" disabled={busy} onClick={create} className={`${PRIMARY} w-full px-6 py-3`}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Create room
        </button>
      </div>
    </LobbyDialog>
  );
}
