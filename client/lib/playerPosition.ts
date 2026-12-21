// Where a remote player is, however far away: from their live moves when they are
// near enough for the server to send those, else from the once-a-second radar.
import type { Vector3 } from 'three';

import type { RemotePlayerSnapshot } from '@/hooks/useArenaSocket';
import { radarPosition } from '@/lib/radar';
import { terrainHeight } from '../../shared/terrain';

/** Height of a standing player's position (their eyes) above the ground, near enough for a label. */
const EYES_ABOVE_GROUND = 3;
const MAX_AHEAD_S = 0.3;

/** Writes it into `out`; false (and `out` untouched) if nobody knows. */
export function playerPosition(id: string, snapshot: RemotePlayerSnapshot | undefined, out: Vector3): boolean {
  if (snapshot) {
    const ahead = Math.min((performance.now() - snapshot.time) / 1000, MAX_AHEAD_S);
    out.copy(snapshot.position).addScaledVector(snapshot.velocity, ahead);
    return true;
  }
  const dot = radarPosition(id);
  if (!dot) return false;
  out.set(dot.x, terrainHeight(dot.x, dot.z) + EYES_ABOVE_GROUND, dot.z);
  return true;
}
