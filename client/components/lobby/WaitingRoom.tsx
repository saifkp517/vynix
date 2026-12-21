"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { Crown, Globe, Lock } from "lucide-react";
import { errorText, type RoomInfo } from "@/lib/lobby";
import { PRIMARY, RING } from "./LobbyDialog";

/** A player-made room before its match starts. */
export function WaitingRoom({
  room,
  players,
  isHost,
  starting,
  onStart,
  onLeave,
}: {
  room: RoomInfo;
  players: { socketId: string; username: string }[];
  isHost: boolean;
  /** The match has started and the page is about to change. */
  starting: boolean;
  onStart: () => Promise<void>;
  onLeave: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const enough = players.length >= 2;

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      await onStart();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const VisibilityIcon = room.visibility === "public" ? Globe : Lock;

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -12 }}
      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
      className="relative z-10 m-auto flex max-h-full w-full max-w-md flex-col rounded-3xl border border-white/[0.08] bg-white/[0.03] p-5 shadow-[0_20px_60px_-15px_rgba(0,0,0,0.7)] backdrop-blur-2xl sm:p-6"
    >
      <div className="mb-4 text-center">
        <h2 className="font-display text-3xl font-medium tabular-nums text-white">Room {room.roomId}</h2>
        <p className="mt-1.5 flex items-center justify-center gap-1.5 text-xs text-neutral-300">
          <VisibilityIcon className="h-3.5 w-3.5" />
          {room.visibility === "public" ? "Public" : "Friends of the host only"} · {room.durationMs / 60_000} min match
        </p>
      </div>

      <p className="mb-2 text-xs tabular-nums text-neutral-400">Players {players.length}/{room.maxPlayers}</p>
      <ul className="mb-5 grid min-h-0 grid-cols-2 gap-2 overflow-y-auto">
        {players.map((p) => (
          <li key={p.socketId} className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-black/20 px-3 py-2 text-sm text-white">
            <span className="truncate">{p.username}</span>
            {p.socketId === room.hostSocketId && (
              <Crown aria-label="Host" className="ml-auto h-3.5 w-3.5 shrink-0 text-amber-300" />
            )}
          </li>
        ))}
      </ul>

      {error && <p role="alert" className="mb-3 text-center text-xs text-red-300">{error}</p>}
      {starting ? (
        <p role="status" className="py-3 text-center text-sm text-emerald-300">Match starting…</p>
      ) : isHost ? (
        <button type="button" disabled={busy || !enough} onClick={start} className={`${PRIMARY} w-full px-6 py-3`}>
          {enough ? "Start match" : "Waiting for another player"}
        </button>
      ) : (
        <p role="status" className="py-3 text-center text-sm text-neutral-300">
          Waiting for {room.hostName || "the host"} to start
        </p>
      )}
      <button
        type="button"
        disabled={starting}
        onClick={onLeave}
        className={`mt-3 w-full rounded-full border border-white/[0.08] py-3 text-xs text-neutral-200 transition-colors enabled:hover:bg-white/[0.06] disabled:opacity-40 ${RING}`}
      >
        Leave room
      </button>
    </motion.div>
  );
}
