"use client";

// A player-made room before it starts.

import { useState } from "react";
import { Globe, Lock } from "lucide-react";

import { Screen } from "@/components/menu/Frame";
import { Button, ListRow, Notice, Panel, Spinner } from "@/components/ui";
import { errorText, type RoomInfo } from "@/lib/lobby";
import { usePlayerStore } from "@/hooks/usePlayerStore";
import { canJoinTeam, countTeams, TEAM_COLOR, TEAM_NAME, TEAM_SIZE, TEAMS, type Team } from "../../../shared/teams";

interface RoomPlayer {
  playerId: string;
  username: string;
  team?: Team;
}

export function WaitingRoomScreen({
  room,
  players,
  isHost,
  starting,
  onStart,
  onSetTeam,
  onLeave,
}: {
  room: RoomInfo;
  players: RoomPlayer[];
  isHost: boolean;
  /** Play has started and the page is about to change. */
  starting: boolean;
  onStart: () => Promise<void>;
  onSetTeam: (team: Team) => Promise<void>;
  onLeave: () => void;
}) {
  const me = usePlayerStore((s) => s.playerId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const teams = room.mode === "teams";
  const count = countTeams(players);
  const emptyTeam = teams ? TEAMS.find((t) => !count[t]) : undefined;
  const enough = players.length >= 2 && !emptyTeam;
  const waitingFor = players.length < 2 ? "Waiting for another player" : `${TEAM_NAME[emptyTeam ?? "blue"]} needs a player`;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const seats = (members: RoomPlayer[], size: number, columns = "") => (
    <ul className={columns}>
      {members.map((p) => (
        <ListRow key={p.playerId} name={p.username} status={p.playerId === room.hostId ? "Host" : undefined} isYou={p.playerId === me} />
      ))}
      {members.length < size && <ListRow empty name={`${size - members.length} open ${size - members.length === 1 ? "seat" : "seats"}`} />}
    </ul>
  );

  const VisibilityIcon = room.visibility === "public" ? Globe : Lock;

  let status: string;
  if (starting) status = "Starting…";
  else if (!isHost) status = `Waiting for ${room.hostName || "the host"} to start`;
  else status = enough ? "Start" : waitingFor;

  return (
    <Screen
      title={`Room ${room.roomId}`}
      notice={error && <Notice tone="error">{error}</Notice>}
      bar={
        <>
          <Button variant="secondary" disabled={starting} onClick={onLeave}>Leave room</Button>
          <Button
            disabled={starting || !isHost || busy || !enough}
            onClick={() => run(onStart)}
            className="min-w-0 flex-1 sm:w-72 sm:flex-none sm:short:w-56"
          >
            {starting ? <Spinner label={status} className="text-inherit" /> : <span role="status">{status}</span>}
          </Button>
        </>
      }
    >
      <div className="m-auto flex w-full max-w-4xl flex-col gap-3 short:gap-1.5">
        <div className="text-center short:flex short:items-baseline short:justify-center short:gap-3">
          <h2 className="text-2xl font-medium tabular-nums moon-shadow short:text-lg">Room {room.roomId}</h2>
          <p className="mt-1 flex items-center justify-center gap-1.5 text-xs text-moon-haze moon-shadow">
            <VisibilityIcon aria-hidden strokeWidth={1.5} className="size-3.5" />
            <span className="tabular-nums">
              {room.visibility === "public" ? "Public" : "Friends of the host only"}{teams && " · Teams"} · {players.length}/{room.maxPlayers} players
            </span>
          </p>
        </div>

        {teams ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {TEAMS.map((team) => {
              const members = players.filter((p) => p.team === team);
              const mine = members.some((p) => p.playerId === me);
              const full = members.length >= TEAM_SIZE;
              const tooFarAhead = !canJoinTeam(team, players.filter((p) => p.playerId !== me));
              return (
                <Panel key={team} className="self-start">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-medium tabular-nums" style={{ color: TEAM_COLOR[team] }}>
                      {TEAM_NAME[team]} {members.length}/{TEAM_SIZE}
                    </h3>
                    <Button size="sm" variant="secondary" disabled={busy || starting || mine || full || tooFarAhead} onClick={() => run(() => onSetTeam(team))}>
                      {mine ? "Your team" : full ? "Full" : tooFarAhead ? "Too far ahead" : `Join ${TEAM_NAME[team]}`}
                    </Button>
                  </div>
                  <div className="mt-1">{seats(members, TEAM_SIZE)}</div>
                </Panel>
              );
            })}
          </div>
        ) : (
          <Panel>{seats(players, room.maxPlayers, "sm:grid sm:grid-cols-2 sm:gap-x-4")}</Panel>
        )}

        {teams && enough && count.blue !== count.orange && (
          <p className="text-center text-xs text-moon-white moon-shadow">
            Uneven teams: {count.blue} against {count.orange}. You can still play.
          </p>
        )}
      </div>
    </Screen>
  );
}
