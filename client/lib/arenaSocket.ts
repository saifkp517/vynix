// The connection the arena talks through. It is the game server's socket, except
// in the tutorial, which puts a local stand-in here (lib/tutorial) so the same
// movement, effects and HUD run with no server.
import socket from './socket';

/** What the arena needs from a socket: the game socket has all of it. */
export interface ArenaSocket {
  id?: string;
  connected: boolean;
  on(event: string, handler: (...args: never[]) => void): unknown;
  off(event: string, handler: (...args: never[]) => void): unknown;
  emit(event: string, ...args: unknown[]): unknown;
  disconnect(): unknown;
}

let current: ArenaSocket = socket as ArenaSocket;

export function arenaSocket(): ArenaSocket {
  return current;
}

/** Puts `local` in place of the game socket. Returns the function that takes it out again. */
export function setArenaSocket(local: ArenaSocket): () => void {
  current = local;
  return () => {
    if (current === local) current = socket as ArenaSocket;
  };
}
