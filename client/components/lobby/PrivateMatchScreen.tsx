"use client";

// Player-made rooms: make one, or join one from the public list or by its number.

import { useEffect, useState, type FormEvent } from "react";
import { Globe, Lock, Swords, Users } from "lucide-react";

import { Screen } from "@/components/menu/Frame";
import { Button, ListRow, Notice, Panel, SegmentedControl, Spinner, TextField } from "@/components/ui";
import { errorText, lobbyRequest, type RoomInfo } from "@/lib/lobby";
import type { RoomMode } from "../../../shared/teams";

const REFRESH_MS = 3000;

const MODES = [
  { value: "ffa", label: <><Swords aria-hidden strokeWidth={1.5} className="size-3.5" />Free for all</> },
  { value: "teams", label: <><Users aria-hidden strokeWidth={1.5} className="size-3.5" />Teams</> },
] as const;
const VISIBILITY = [
  { value: "public", label: <><Globe aria-hidden strokeWidth={1.5} className="size-3.5" />Public</> },
  { value: "private", label: <><Lock aria-hidden strokeWidth={1.5} className="size-3.5" />Private</> },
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
  onCreate: (visibility: "public" | "private", mode: RoomMode) => Promise<void>;
  onJoin: (roomId: string) => Promise<void>;
  onBack: () => void;
}) {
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
      await onCreate(visibility, mode);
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
      title="Private room"
      notice={error && <Notice tone="error">{error}</Notice>}
      bar={
        <>
          <Button variant="secondary" onClick={onBack}>Back</Button>
          <Button disabled={creating} onClick={create} data-opens="account" className="flex-1 sm:w-72 sm:flex-none sm:short:w-56">
            {creating ? "Creating…" : "Create room"}
          </Button>
        </>
      }
    >
      <div className="mx-auto grid w-full max-w-3xl gap-3 sm:my-auto sm:grid-cols-2">
        <Panel title="New room">
          <div className="flex flex-col gap-3 short:gap-1.5">
            <SegmentedControl label="Mode" value={mode} options={MODES} onChange={setMode} />
            <SegmentedControl label="Who can join" value={visibility} options={VISIBILITY} onChange={setVisibility} />
            <p className="text-xs text-moon-mute">
              {visibility === "public" ? "Anyone can join." : "Only your friends can join."}
            </p>
          </div>
        </Panel>

        <RoomList joining={joining} onJoin={join} />
      </div>
    </Screen>
  );
}

const statusOf = (room: RoomInfo) => (room.status === "waiting" ? "Waiting" : "Playing");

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
    <Panel title="Public rooms">
      <form onSubmit={joinByCode} className="flex gap-2">
        <TextField
          label="Room number"
          hideLabel
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 4))}
          placeholder="Room number"
          inputMode="numeric"
          autoComplete="off"
        />
        <Button type="submit" size="sm" variant="secondary" disabled={joining || code.length !== 4}>Join</Button>
      </form>
      {error && <Notice tone="error" className="mt-2">{error}</Notice>}
      {!rooms && !error && <Spinner label="Loading…" className="my-3" />}
      {rooms?.length === 0 && <p className="py-3 text-moon-mute">No public rooms right now.</p>}
      <ul aria-label="Public rooms" className="mt-1 max-h-56 min-h-0 overflow-y-auto moon-scroll short:max-h-28">
        {sorted.map((room) => {
          const full = peopleIn(room) >= room.maxPlayers; // bots make room
          return (
            <ListRow
              key={room.roomId}
              name={`${isQuick(room) ? "Public arena" : room.hostName ? `${room.hostName}’s room` : "Open room"} ${room.roomId}`}
              status={`${room.mode === "teams" ? "Teams · " : ""}${statusOf(room)} · ${countOf(room)}`}
            >
              <Button size="sm" variant="secondary" disabled={joining || full} onClick={() => onJoin(room.roomId)}>
                {full ? "Full" : "Join"}
              </Button>
            </ListRow>
          );
        })}
      </ul>
    </Panel>
  );
}
