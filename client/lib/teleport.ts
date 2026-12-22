// Puts the local player somewhere else: the tutorial asks, TPP does it on its
// next frame. Nothing asks in a match.
export interface Teleport {
  x: number;
  y: number;
  z: number;
  /** Camera heading afterwards (forward is (-sin yaw, -cos yaw)). */
  yaw: number;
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
