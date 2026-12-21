"use client";

import { useEffect, useState } from "react";
import { errorText, lobbyRequest, type RoomInfo } from "@/lib/lobby";
import { LobbyDialog, SMALL } from "./LobbyDialog";

const REFRESH_MS = 3000;

export function PublicRoomsDialog({
  open,
  onClose,
  onJoin,
}: {
  open: boolean;
  onClose: () => void;
  onJoin: (roomId: string) => Promise<void>;
}) {
  return (
    <LobbyDialog open={open} title="Public rooms" onClose={onClose}>
      <RoomList onJoin={onJoin} />
    </LobbyDialog>
  );
}

function statusOf(room: RoomInfo) {
  const minutes = room.durationMs / 60_000;
  if (room.status === "waiting" || !room.startTime) return `Waiting · ${minutes} min match`;
  const left = Math.max(1, Math.ceil((room.startTime + room.durationMs - Date.now()) / 60_000));
  return `Playing · ${Math.min(left, minutes)} min left`;
}

const isQuick = (room: RoomInfo) => room.botCount !== undefined;
const peopleIn = (room: RoomInfo) => room.playerCount - (room.botCount ?? 0);

function countOf(room: RoomInfo) {
  const people = peopleIn(room);
  if (!room.botCount) return `${room.playerCount}/${room.maxPlayers}`;
  return `${people} ${people === 1 ? "player" : "players"} + ${room.botCount} ${room.botCount === 1 ? "bot" : "bots"}`;
}

function RoomList({ onJoin }: { onJoin: (roomId: string) => Promise<void> }) {
  const [rooms, setRooms] = useState<RoomInfo[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Mounted only while the dialog is open, so polling stops when it closes.
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const reply = await lobbyRequest<{ rooms: RoomInfo[] }>("rooms:list");
        if (!live) return;
        setRooms(reply.rooms);
        setListError(null);
      } catch (err) {
        if (live) setListError(errorText(err));
      }
      if (live) timer = setTimeout(load, REFRESH_MS);
    };
    void load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);

  const join = async (roomId: string) => {
    setBusy(true);
    setJoinError(null);
    try {
      await onJoin(roomId);
    } catch (err) {
      setJoinError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  // Waiting rooms first, most real players first.
  const sorted = [...(rooms ?? [])].sort(
    (a, b) => Number(a.status === "playing") - Number(b.status === "playing") || peopleIn(b) - peopleIn(a),
  );
  const error = joinError ?? listError;

  return (
    <div className="space-y-3">
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      {!rooms && !error && <p className="text-xs text-neutral-400">Loading…</p>}
      {rooms?.length === 0 && <p className="text-xs text-neutral-400">No public rooms right now. Create one to get started.</p>}
      {sorted.map((room) => {
        const full = room.playerCount >= room.maxPlayers;
        return (
          <div key={room.roomId} className="flex items-center gap-3 rounded-xl border border-white/[0.08] px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-white">
                {isQuick(room) ? "Quick match" : room.hostName ? `${room.hostName}’s room` : "Open room"}
                <span className="ml-2 text-xs tabular-nums text-neutral-400">{room.roomId}</span>
              </p>
              <p className="text-[11px] text-neutral-400">{room.mode === "teams" && "Teams · "}{statusOf(room)}</p>
            </div>
            <span className="text-xs tabular-nums text-neutral-300">{countOf(room)}</span>
            <button type="button" disabled={busy || full} onClick={() => join(room.roomId)} className={SMALL}>
              {full ? "Full" : "Join"}
            </button>
          </div>
        );
      })}
    </div>
  );
}
