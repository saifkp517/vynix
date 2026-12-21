// Lobby requests to the game server (server/src/game/social): each one gets a
// reply through socket.io's ack, `{ error }` or a result.
import socket from "@/lib/socket";
import type { RoomMode } from "../../shared/teams";

export interface RoomInfo {
  /** 4 digits; reused once the room is gone. */
  roomId: string;
  hostSocketId: string;
  /** Empty if a running match has no host left. */
  hostName: string;
  visibility: "public" | "private";
  durationMs: number;
  status: "waiting" | "playing";
  startTime?: number;
  playerCount: number;
  /** Bots among `playerCount`; set only for quick matches. */
  botCount?: number;
  maxPlayers: number;
  mode: RoomMode;
}

export interface Person {
  id: number;
  username: string;
}

export interface Friend extends Person {
  online: boolean;
  playing: boolean;
  /** The room they're hosting, if any. */
  room?: RoomInfo;
}

const TIMEOUT_MS = 6000;

/** Sends a request, connecting first if needed. Throws an Error with a message to show. */
export async function lobbyRequest<T>(event: string, payload: object = {}): Promise<T> {
  if (!socket.connected) socket.connect();
  let reply: (T & { error?: string }) | undefined;
  try {
    reply = await socket.timeout(TIMEOUT_MS).emitWithAck(event, payload);
  } catch {
    throw new Error("Can't reach the server. Try again in a moment.");
  }
  if (reply?.error) throw new Error(reply.error);
  return reply as T;
}

export const errorText = (err: unknown) =>
  err instanceof Error ? err.message : "Something went wrong. Try again.";
