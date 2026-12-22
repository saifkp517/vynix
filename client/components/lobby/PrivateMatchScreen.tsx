"use client";

// Player-made rooms: make one, or join one from the public list or by its number.

import { useEffect, useState, type FormEvent } from "react";
import { Globe, Loader2, Lock, Swords, Users } from "lucide-react";

import { ErrorNote, Screen } from "@/components/menu/Frame";
import { Segmented } from "@/components/menu/Segmented";
import { INPUT, PANEL, PRIMARY, SECONDARY, SMALL } from "@/components/menu/theme";
import { errorText, lobbyRequest, type RoomInfo } from "@/lib/lobby";
import type { RoomMode } from "../../../shared/teams";

// Must match CUSTOM_DURATIONS_MIN in server/src/game/rooms/rooms.constants.ts.
const MINUTES = [5, 10, 15, 20].map((m) => ({ value: m, label: `${m} min` }));
const REFRESH_MS = 3000;

const MODES = [
  { value: "ffa", label: <><Swords aria-hidden className="h-3.5 w-3.5" />Free for all</> },
  { value: "teams", label: <><Users aria-hidden className="h-3.5 w-3.5" />Teams</> },
] as const;
const VISIBILITY = [
  { value: "public", label: <><Globe aria-hidden className="h-3.5 w-3.5" />Public</> },
  { value: "private", label: <><Lock aria-hidden className="h-3.5 w-3.5" />Private</> },
] as const;

export function PrivateMatchScreen({
  loggedIn,
  onSignUp,
  onCreate,
  onJoin,
  onBack,
}: {
  loggedIn: boolean;
  /** Hosting needs an account. */
  onSignUp: () => void;
  onCreate: (minutes: number, visibility: "public" | "private", mode: RoomMode) => Promise<void>;
  onJoin: (roomId: string) => Promise<void>;
  onBack: () => void;
}) {
  const [minutes, setMinutes] = useState(10);
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [mode, setMode] = useState<RoomMode>("ffa");
  const [creating, setCreating] = useState(false);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    if (!loggedIn) return onSignUp();
    setCreating(true);
    setError(null);
    try {
      await onCreate(minutes, visibility, mode);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setCreating(false);
    }
  };
  const join = async (roomId: string) => {
    setJoining(true);
    setError(null);
    try {
      await onJoin(roomId);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setJoining(false);
    }
  };

  return (
    <Screen
      title="Private match"
      notice={<ErrorNote>{error}</ErrorNote>}
      bar={
        <>
          <button type="button" onClick={onBack} className={SECONDARY}>
            Back
          </button>
          <button type="button" disabled={creating} onClick={create} data-opens="account" className={`${PRIMARY} flex-1 sm:w-80 sm:flex-none sm:short:w-64`}>
            {creating && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
            Create room
          </button>
        </>
      }
    >
      <div className="mx-auto grid w-full max-w-3xl gap-3 sm:my-auto sm:grid-cols-2">
        <section className={`${PANEL} flex min-w-0 flex-col gap-3 p-4 short:gap-1.5 short:p-2.5`}>
          <h2 className="font-display text-base font-medium short:sr-only">New room</h2>
          <Segmented label="Mode" name="room-mode" value={mode} options={MODES} onChange={setMode} />
          <Segmented label="Match length" name="room-length" value={minutes} options={MINUTES} onChange={setMinutes} />
          <Segmented label="Who can join" name="room-visibility" value={visibility} options={VISIBILITY} onChange={setVisibility} />
          <p className="text-xs text-neutral-400">
            {visibility === "public" ? "Anyone can join." : "Only your friends can join."}
          </p>
        </section>

        <RoomList joining={joining} onJoin={join} />
      </div>
    </Screen>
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

function RoomList({ joining, onJoin }: { joining: boolean; onJoin: (roomId: string) => void }) {
  const [rooms, setRooms] = useState<RoomInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");

  // Polls only while this screen is up.
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const reply = await lobbyRequest<{ rooms: RoomInfo[] }>("rooms:list");
        if (!live) return;
        setRooms(reply.rooms);
        setError(null);
      } catch (err) {
        if (live) setError(errorText(err));
      }
      if (live) timer = setTimeout(load, REFRESH_MS);
    };
    void load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);

  // Waiting rooms first, most real players first.
  const sorted = [...(rooms ?? [])].sort(
    (a, b) => Number(a.status === "playing") - Number(b.status === "playing") || peopleIn(b) - peopleIn(a),
  );

  const joinByCode = (e: FormEvent) => {
    e.preventDefault();
    if (code.length === 4) onJoin(code);
  };

  return (
    <section className={`${PANEL} flex min-h-0 min-w-0 flex-col gap-2 p-4 short:gap-1.5 short:p-2.5`}>
      <h2 className="font-display text-base font-medium short:sr-only">Public rooms</h2>
      <form onSubmit={joinByCode} className="flex gap-2">
        <label htmlFor="room-code" className="sr-only">Room number</label>
        <input
          id="room-code"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 4))}
          placeholder="Room number"
          inputMode="numeric"
          autoComplete="off"
          className={`${INPUT} tabular-nums`}
        />
        <button type="submit" disabled={joining || code.length !== 4} className={SMALL}>
          Join
        </button>
      </form>
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      {!rooms && !error && <p className="py-2 text-sm text-neutral-400">Loading…</p>}
      {rooms?.length === 0 && <p className="py-2 text-sm text-neutral-400">No public rooms right now.</p>}
      <ul aria-label="Public rooms" className="max-h-56 min-h-0 divide-y divide-white/[0.06] overflow-y-auto short:max-h-28">
        {sorted.map((room) => {
          const full = room.playerCount >= room.maxPlayers;
          return (
            <li key={room.roomId} className="flex items-center gap-2 py-1.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-white">
                  {isQuick(room) ? "Quick match" : room.hostName ? `${room.hostName}’s room` : "Open room"}
                  <span className="ml-2 text-xs tabular-nums text-neutral-400">{room.roomId}</span>
                </p>
                <p className="truncate text-xs text-neutral-400">
                  {room.mode === "teams" && "Teams · "}{statusOf(room)} · {countOf(room)}
                </p>
              </div>
              <button type="button" disabled={joining || full} onClick={() => onJoin(room.roomId)} className={SMALL}>
                {full ? "Full" : "Join"}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
