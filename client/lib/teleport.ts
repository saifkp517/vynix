// Puts the local player somewhere else: the tutorial asks, or the server, when we
// come back or it refused a move. TPP does it on its next frame.
export interface Teleport {
  x: number;
  y: number;
  z: number;
  /** Camera heading afterwards (forward is (-sin yaw, -cos yaw)). Left alone if missing. */
  yaw?: number;
}

let pending: Teleport | null = null;

export function requestTeleport(to: Teleport): void {
  pending = to;
}

export function takeTeleport(): Teleport | null {
  const to = pending;
  pending = null;
  return to;
}
