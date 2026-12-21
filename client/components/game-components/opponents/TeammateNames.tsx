// Every living teammate's name, floating over them at the same size wherever they
// are on the map, through hills and trees. Enemies' names never show.
import { useRef, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { MathUtils, Vector3, type Group } from 'three';

import type { RemotePlayerSnapshot } from '@/hooks/useArenaSocket';
import { usePlayerStore } from '@/hooks/usePlayerStore';
import { useRoomStore } from '@/hooks/useRoomStore';
import { playerPosition } from '@/lib/playerPosition';
import { radarPosition } from '@/lib/radar';
import { TEAMMATE_COLOR, useMyTeam } from '@/lib/teams';

type Snapshots = RefObject<Record<string, RemotePlayerSnapshot>>;

/** Above the health bar, which sits at the player's position. */
const NAME_LIFT = 1.2;
/** How fast a name catches up with its player... */
const FOLLOW_RATE = 12;
/** ...unless it is this far off: they respawned. */
const JUMP = 60;

const target = new Vector3();

export function TeammateNames({ snapshotRef }: { snapshotRef: Snapshots }) {
  const me = usePlayerStore((s) => s.socketId);
  const team = useMyTeam();
  const players = useRoomStore((s) => s.players);
  if (!team) return null;
  return players
    .filter((p) => p.team === team && p.socketId !== me)
    .map((p) => <TeammateName key={p.socketId} id={p.socketId} name={p.username} snapshotRef={snapshotRef} />);
}

function TeammateName({ id, name, snapshotRef }: { id: string; name: string; snapshotRef: Snapshots }) {
  const group = useRef<Group>(null);
  const label = useRef<HTMLDivElement>(null);
  const shown = useRef(false);

  useFrame((_, delta) => {
    if (!group.current || !label.current) return;
    const alive = !!radarPosition(id); // the dead aren't on the radar
    label.current.style.visibility = alive ? 'visible' : 'hidden';
    if (!alive) {
      shown.current = false;
      return;
    }

    playerPosition(id, snapshotRef.current[id], target);
    target.y += NAME_LIFT;

    const at = group.current.position;
    if (!shown.current || at.distanceTo(target) > JUMP) at.copy(target);
    else {
      at.set(
        MathUtils.damp(at.x, target.x, FOLLOW_RATE, delta),
        MathUtils.damp(at.y, target.y, FOLLOW_RATE, delta),
        MathUtils.damp(at.z, target.z, FOLLOW_RATE, delta),
      );
    }
    shown.current = true;
  });

  return (
    <group ref={group}>
      {/* A fixed z-index: the default one goes negative past the view distance. */}
      <Html center zIndexRange={[1, 1]} style={{ pointerEvents: 'none' }}>
        <div
          ref={label}
          style={{
            visibility: 'hidden',
            whiteSpace: 'nowrap',
            fontSize: '12px',
            fontWeight: 600,
            color: TEAMMATE_COLOR,
            textShadow: '0 1px 3px rgba(0,0,0,0.9)',
          }}
        >
          {name}
        </div>
      </Html>
    </group>
  );
}
