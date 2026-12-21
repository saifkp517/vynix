import type { RoomMode, Team, TeamScores } from "../../shared/teams";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import socket from "@/lib/socket";
import { lobbyRequest, type RoomInfo } from "@/lib/lobby";
import { useRoomStore, Player } from "./useRoomStore";
import { usePlayerStore } from "./usePlayerStore";

export const MATCH_SIZE = 5;

/** Tells the server which role to put us in the next match with. Send it right before any request to join one. */
function sendRole() {
  if (!socket.connected) socket.connect();
  socket.emit("setRole", usePlayerStore.getState().role);
}

/**
 * Owns the entire lobby-side socket conversation (flow C0–C1):
 *  - opens the socket + emits `requestMatchmaking` / `cancelMatchmaking`
 *  - listens for every server reply and folds it into local state / useRoomStore
 *  - routes to /forest/[roomId] once the room fills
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
  // The player-made room we're in; null for quick matches.
  const [room, setRoom] = useState<RoomInfo | null>(null);
  const [roomStarted, setRoomStarted] = useState(false);
  // Joined a running quick match from the public list: nothing to wait for.
  const [joinedQuick, setJoinedQuick] = useState(false);
  const players = useRoomStore((s) => s.players);

  const reset = useCallback((message: string | null = null) => {
    setStatus("Find Match");
    setIsMatchmaking(false);
    setRoomId(null);
    setRoom(null);
    setRoomStarted(false);
    setJoinedQuick(false);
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

    // Room is assigned as soon as the player is placed — this does NOT mean the
    // match is full yet. Bots trickle in afterward; the redirect effect below
    // waits for the player count to hit MATCH_SIZE.
    const handleRoomAssigned = ({ roomId, room }: { roomId: string; room?: RoomInfo }) => {
      setRoom(room ?? null);
      useRoomStore.getState().setTeamScores(null); // the server sends them if there are teams
      setRoomStarted(false);
      if (room) {
        setRoomId(roomId);
        setError(null);
        return;
      }
      setStatus("Room found — waiting for lobby to fill");
      setRoomId(roomId);
    };

    const handlePlayerJoined = (player: any) => {
      useRoomStore.getState().addPlayers([
        {
          socketId: player.id,
          room: "",
          position: player.position,
          velocity: player.velocity,
          cameraDirection: player.cameraDirection,
          username: player.username,
          role: player.role,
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

    const handleSpawnPoint = (spawnPoint: any) => {
      useRoomStore.getState().setSpawnPoint(spawnPoint);
    };

    const handleGameStarted = ({ startTime, duration }: { startTime: number; duration: number }) => {
      useRoomStore.getState().setMatchTiming({ startTime, duration });
      setRoomStarted(true);
    };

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

  // Once the room fills to match size, hold briefly on "Match starting" then
  // hand off to the room route (roomAssigned already fired earlier).
  useEffect(() => {
    if (!isMatchmaking || !roomId) return;
    if (players.length < MATCH_SIZE && !joinedQuick) return;

    setStatus("Match starting...");
    const timeout = setTimeout(() => {
      router.push(`/forest/${roomId}`);
    }, 900);

    return () => clearTimeout(timeout);
  }, [isMatchmaking, roomId, players.length, joinedQuick, router]);

  // Player-made rooms go when the host starts, or at once when joining late.
  const customRoomId = room?.roomId;
  useEffect(() => {
    if (!customRoomId || !roomStarted) return;
    const timeout = setTimeout(() => router.push(`/forest/${customRoomId}`), 900);
    return () => clearTimeout(timeout);
  }, [customRoomId, roomStarted, router]);

  // These throw an Error with a message to show. The server's `roomAssigned`
  // event, not the reply, is what puts us in the room.
  const createRoom = useCallback(async (minutes: number, visibility: "public" | "private", mode: RoomMode) => {
    sendRole();
    await lobbyRequest("rooms:create", { minutes, visibility, mode });
  }, []);
  const joinRoom = useCallback(async (roomId: string, username: string) => {
    sendRole();
    const { room } = await lobbyRequest<{ room: RoomInfo | null }>("rooms:join", { roomId, username });
    if (room) return;
    // Only player-made rooms are described: this is a quick match, already running.
    setError(null);
    setRoomId(roomId);
    setJoinedQuick(true);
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
    void lobbyRequest("rooms:leave").catch(() => {});
  }, [reset]);

  const findMatch = useCallback((username: string) => {
    sendRole();
    useRoomStore.getState().setPlayers([]);
    setRoomId(null);
    setJoinedQuick(false);
    setError(null);
    socket.emit("requestMatchmaking", { username, mode: usePlayerStore.getState().mode });
    setIsMatchmaking(true);
    setStatus("Searching...");
    // Only if still searching: a rejection or a found room may have come first.
    setTimeout(() => setStatus((s) => (s === "Searching..." || s === "Matchmaking..." ? "Finding opponents..." : s)), 1500);
  }, []);

  const cancelMatch = useCallback(() => {
    socket.emit("cancelMatchmaking");
    reset();
  }, [reset]);

  const clearError = useCallback(() => setError(null), []);
  const isHost = !!room && room.hostSocketId === socket.id;

  return {
    status, isMatchmaking, roomId, players, error, clearError, findMatch, cancelMatch,
    room, roomStarted, isHost, createRoom, joinRoom, startRoom, setTeam, leaveRoom,
  };
}
