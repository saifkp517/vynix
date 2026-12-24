"use client";

// A player-made room before it starts.

import { useState } from "react";
import { Globe, Loader2, Lock } from "lucide-react";

import { ErrorNote, Screen } from "@/components/menu/Frame";
import { PANEL, PRIMARY, SECONDARY, SMALL } from "@/components/menu/theme";
import { errorText, type RoomInfo } from "@/lib/lobby";
import { usePlayerStore } from "@/hooks/usePlayerStore";
import { canJoinTeam, countTeams, TEAM_COLOR, TEAM_NAME, TEAM_SIZE, TEAMS, type Team } from "../../../shared/teams";
import { PlayerSlot, type SlotPlayer } from "./PlayerSlot";

interface RoomPlayer extends SlotPlayer {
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

  const slot = (player: RoomPlayer | undefined, i: number) => (
    <PlayerSlot
      key={player?.playerId ?? i}
      player={player}
      you={!!player && player.playerId === me}
      host={!!player && player.playerId === room.hostId}
    />
  );
  const seats = (members: RoomPlayer[], size: number) =>
    Array.from({ length: Math.max(size, members.length) }, (_, i) => slot(members[i], i));

  const VisibilityIcon = room.visibility === "public" ? Globe : Lock;

  let status: string;
  if (starting) status = "Starting…";
  else if (!isHost) status = `Waiting for ${room.hostName || "the host"} to start`;
  else status = enough ? "Start" : waitingFor;

  return (
    <Screen
      title={`Room ${room.roomId}`}
      notice={<ErrorNote>{error}</ErrorNote>}
      bar={
        <>
          <button type="button" disabled={starting} onClick={onLeave} className={SECONDARY}>
            Leave room
          </button>
          <button
            type="button"
            disabled={starting || !isHost || busy || !enough}
            onClick={() => run(onStart)}
            className={`${PRIMARY} min-w-0 flex-1 !whitespace-normal sm:w-80 sm:flex-none sm:short:w-64`}
          >
            {(starting || busy) && <Loader2 aria-hidden className="h-4 w-4 shrink-0 animate-spin" />}
            <span role="status" className="leading-tight">{status}</span>
          </button>
        </>
      }
    >
      <div className="m-auto flex w-full max-w-4xl flex-col gap-3 short:gap-1.5">
        <div className="text-center short:flex short:items-baseline short:justify-center short:gap-3">
          <h2 className="font-display text-3xl font-medium tabular-nums short:text-xl">Room {room.roomId}</h2>
          <p className="mt-1 flex items-center justify-center gap-1.5 text-xs text-neutral-300">
            <VisibilityIcon aria-hidden className="h-3.5 w-3.5" />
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
                <section key={team} aria-label={TEAM_NAME[team]} className={`${PANEL} flex min-w-0 flex-col gap-2 p-3 short:gap-1.5 short:p-2`}>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold" style={{ color: TEAM_COLOR[team] }}>
                      {TEAM_NAME[team]} <span className="tabular-nums">{members.length}/{TEAM_SIZE}</span>
                    </h3>
                    <button type="button" disabled={busy || starting || mine || full || tooFarAhead} onClick={() => run(() => onSetTeam(team))} className={SMALL}>
                      {mine ? "Your team" : full ? "Full" : tooFarAhead ? "Too far ahead" : `Join ${TEAM_NAME[team]}`}
                    </button>
                  </div>
                  <ul className="grid grid-cols-5 gap-1.5">{seats(members, TEAM_SIZE)}</ul>
                </section>
              );
            })}
          </div>
        ) : (
          <div className={`${PANEL} p-3 short:p-2`}>
            <ul className="grid grid-cols-4 gap-1.5 sm:grid-cols-10 sm:gap-2 short:gap-1.5">{seats(players, room.maxPlayers)}</ul>
          </div>
        )}

        {teams && enough && count.blue !== count.orange && (
          <p className="text-center text-xs text-amber-200">
            Uneven teams: {count.blue} against {count.orange}. You can still play.
          </p>
        )}
      </div>
    </Screen>
  );
}
