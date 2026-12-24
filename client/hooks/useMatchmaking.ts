import type { RoomMode, Team, TeamScores } from "../../shared/teams";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import socket from "@/lib/socket";
import { lobbyRequest, type RoomInfo } from "@/lib/lobby";
import { flushLeave, forgetRun, handOverRun, leaveRun, rememberRun, resumeToken } from "@/lib/run";
import { useRoomStore, Player } from "./useRoomStore";
import { usePlayerStore } from "./usePlayerStore";

/**
 * Owns the entire lobby-side socket conversation (flow C0–C1):
 *  - opens the socket + emits `requestMatchmaking` / `cancelMatchmaking`
 *  - listens for every server reply and folds it into local state / useRoomStore
 *  - routes to /forest/[roomId] as soon as there is a place
 *  - player-made rooms: create, join, start, leave; routes when the host starts
 *
 * page.tsx only consumes what this returns — it never touches `socket` or
 * `useRoomStore` directly.
 */
export function useMatchmaking() {
  const router = useRouter();
  const [status, setStatus] = useState("Find Match");
  const [isMatchmaking, setIsMatchmaking] = useState(false);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The player-made room we're in; null for the arenas Find Match fills.
  const [room, setRoom] = useState<RoomInfo | null>(null);
  const [started, setStarted] = useState(false);
  const players = useRoomStore((s) => s.players);
  const playerId = usePlayerStore((s) => s.playerId);

  const reset = useCallback((message: string | null = null) => {
    setStatus("Find Match");
    setIsMatchmaking(false);
    setRoomId(null);
    setRoom(null);
    setStarted(false);
    setError(message);
    useRoomStore.getState().setPlayers([]);
  }, []);

  useEffect(() => {
    const handleRoomSnapshot = ({ roomPlayers }: { roomPlayers: Record<string, Player> }) => {
      useRoomStore.getState().setPlayers([...Object.values(roomPlayers)]);
    };

    const confirmMatchmaking = () => {
      setStatus("Matchmaking...");
      setIsMatchmaking(true);
    };

    // We have a place. 'gameStarted' follows if play is going on already.
    const handleRoomAssigned = (assigned: { roomId: string; playerId: string; resumeToken?: string; boot?: string; room?: RoomInfo }) => {
      const { roomId, playerId, room } = assigned;
      rememberRun(assigned);
      usePlayerStore.getState().setPlayerId(playerId);
      setRoom(room ?? null);
      useRoomStore.getState().setTeamScores(null); // the server sends them if there are teams
      setStarted(false);
      if (room) {
        setRoomId(roomId);
        setError(null);
        return;
      }
      setStatus("Entering the arena...");
      setRoomId(roomId);
    };

    const handlePlayerJoined = (player: any) => {
      useRoomStore.getState().addPlayers([
        {
          playerId: player.id,
          room: "",
          position: player.position,
          velocity: player.velocity,
          cameraDirection: player.cameraDirection,
          username: player.username,
          team: player.team,
          isDead: player.isDead ?? false,
          kills: player.kills ?? 0,
          deaths: player.deaths ?? 0,
          health: player.health ?? 100,
        },
      ]);
    };

    const handleCancelledMatchmaking = () => {
      setStatus("Find Match");
      setIsMatchmaking(false);
    };

    const handleMatchmakingRejected = ({ message }: { message: string }) => {
      setStatus("Find Match");
      setIsMatchmaking(false);
      setError(message);
    };

    // Still in an arena from before: carry on there at once.
    const handleVisitResumed = () => setStarted(true);
    const handleReplaced = () => {
      handOverRun();
      reset("You entered an arena in another tab.");
    };

    const handleSpawnPoint = (spawnPoint: any) => {
      useRoomStore.getState().setSpawnPoint(spawnPoint);
    };

    const handleGameStarted = () => setStarted(true);

    // Either side of the match page opening: the first scores can come before it does.
    const handleTeamScores = (scores: TeamScores) => useRoomStore.getState().setTeamScores(scores);
    const handleTeamChanged = ({ id, team }: { id: string; team: Team }) => useRoomStore.getState().updatePlayer(id, { team });
    const handleRoomUpdated = ({ room }: { room: RoomInfo }) => setRoom(room);
    const handleRoomClosed = ({ message }: { message: string }) => reset(message);
    const handlePlayerLeft = ({ id }: { id: string }) => useRoomStore.getState().removePlayer(id);
    // Leaving the server means leaving the room or search.
    const handleDisconnect = (reason: string) => {
      if (reason !== "io client disconnect") reset("Connection lost. Try again.");
    };

    socket.on("roomSnapshot", handleRoomSnapshot);
    socket.on("searchingForMatch", confirmMatchmaking);
    socket.on("roomAssigned", handleRoomAssigned);
    socket.on("playerJoined", handlePlayerJoined);
    socket.on("cancelledMatchmaking", handleCancelledMatchmaking);
    socket.on("matchmakingRejected", handleMatchmakingRejected);
    socket.on("visitResumed", handleVisitResumed);
    socket.on("replaced", handleReplaced);
    socket.on("spawnPoint", handleSpawnPoint);
    socket.on("gameStarted", handleGameStarted);
    socket.on("teamScores", handleTeamScores);
    socket.on("teamChanged", handleTeamChanged);
    socket.on("roomUpdated", handleRoomUpdated);
    socket.on("roomClosed", handleRoomClosed);
    socket.on("playerLeft", handlePlayerLeft);
    socket.on("disconnect", handleDisconnect);

    return () => {
      socket.off("roomSnapshot", handleRoomSnapshot);
      socket.off("searchingForMatch", confirmMatchmaking);
      socket.off("roomAssigned", handleRoomAssigned);
      socket.off("playerJoined", handlePlayerJoined);
      socket.off("cancelledMatchmaking", handleCancelledMatchmaking);
      socket.off("matchmakingRejected", handleMatchmakingRejected);
      socket.off("visitResumed", handleVisitResumed);
      socket.off("replaced", handleReplaced);
      socket.off("spawnPoint", handleSpawnPoint);
      socket.off("gameStarted", handleGameStarted);
      socket.off("teamScores", handleTeamScores);
      socket.off("teamChanged", handleTeamChanged);
      socket.off("roomUpdated", handleRoomUpdated);
      socket.off("roomClosed", handleRoomClosed);
      socket.off("playerLeft", handlePlayerLeft);
      socket.off("disconnect", handleDisconnect);
    };
  }, [reset]);

  // Play goes on from the moment Find Match has a place for us. A player-made
  // room goes when the host starts it, with a moment to see that it does.
  const waited = !!room;
  useEffect(() => {
    if (!roomId || !started) return;
    const timeout = setTimeout(() => router.push(`/forest/${roomId}`), waited ? 900 : 0);
    return () => clearTimeout(timeout);
  }, [roomId, started, waited, router]);

  // These throw an Error with a message to show. The server's `roomAssigned`
  // event, not the reply, is what puts us in the room.
  const createRoom = useCallback(async (visibility: "public" | "private", mode: RoomMode) => {
    flushLeave();
    await lobbyRequest("rooms:create", { visibility, mode, resumeToken: resumeToken() });
  }, []);
  const joinRoom = useCallback(async (roomId: string, username: string) => {
    flushLeave();
    const { room } = await lobbyRequest<{ room: RoomInfo | null }>("rooms:join", { roomId, username, resumeToken: resumeToken() });
    if (room) return;
    // Only player-made rooms are described: this is a public arena, and the events are taking us in.
    setError(null);
    setIsMatchmaking(true);
  }, []);
  const startRoom = useCallback(async () => {
    await lobbyRequest("rooms:start");
  }, []);
  const setTeam = useCallback(async (team: Team) => {
    await lobbyRequest("rooms:setTeam", { team });
  }, []);
  const leaveRoom = useCallback(() => {
    reset();
    leaveRun();
  }, [reset]);

  const findMatch = useCallback((username: string) => {
    useRoomStore.getState().setPlayers([]);
    setRoomId(null);
    setError(null);
    if (!socket.connected) socket.connect();
    flushLeave();
    socket.emit("requestMatchmaking", { username, mode: usePlayerStore.getState().mode, resumeToken: resumeToken() });
    setIsMatchmaking(true);
    setStatus("Searching...");
    // Only if still searching: a rejection or a found room may have come first.
    setTimeout(() => setStatus((s) => (s === "Searching..." || s === "Matchmaking..." ? "Finding opponents..." : s)), 1500);
  }, []);

  const cancelMatch = useCallback(() => {
    forgetRun();
    socket.emit("cancelMatchmaking");
    reset();
  }, [reset]);

  const clearError = useCallback(() => setError(null), []);
  const isHost = !!room && room.hostId === playerId;

  return {
    status, isMatchmaking, roomId, players, error, clearError, findMatch, cancelMatch,
    room, roomStarted: started, isHost, createRoom, joinRoom, startRoom, setTeam, leaveRoom,
  };
}
