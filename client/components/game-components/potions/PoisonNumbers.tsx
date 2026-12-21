// "-4" rising from a poisoned player on every poison tick, the same size from any
// distance and through hills and trees.
import { useRef, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import type { Group } from 'three';

import type { RemotePlayerSnapshot } from '@/hooks/useArenaSocket';
import { playerPosition } from '@/lib/playerPosition';
import { POISON_NUMBER_MS, usePoisonNumbers } from '@/lib/poisonNumbers';

type Snapshots = RefObject<Record<string, RemotePlayerSnapshot>>;

/** How far a number rises, in pixels, starting just above the name and health bar. */
const RISE_FROM = 22;
const RISE_BY = 34;

export function PoisonNumbers({ snapshotRef }: { snapshotRef: Snapshots }) {
  const numbers = usePoisonNumbers((s) => s.numbers);
  return numbers.map((n) => (
    <PoisonNumber key={n.key} id={n.playerId} damage={n.damage} at={n.at} snapshotRef={snapshotRef} />
  ));
}

function PoisonNumber({ id, damage, at, snapshotRef }: { id: string; damage: number; at: number; snapshotRef: Snapshots }) {
  const group = useRef<Group>(null);
  const label = useRef<HTMLDivElement>(null);
  const placed = useRef(false);

  useFrame(() => {
    if (!group.current || !label.current) return;
    // Stays where it was if they are gone (the tick that killed them).
    if (playerPosition(id, snapshotRef.current[id], group.current.position)) placed.current = true;
    const age = (performance.now() - at) / POISON_NUMBER_MS;
    label.current.style.visibility = placed.current && age < 1 ? 'visible' : 'hidden';
    label.current.style.opacity = String(Math.min(1, 2 * (1 - age)));
    label.current.style.transform = `translateY(${-RISE_FROM - RISE_BY * age}px)`;
  });

  return (
    <group ref={group}>
      {/* A fixed z-index: the default one goes negative past the view distance. */}
      <Html center zIndexRange={[1, 1]} style={{ pointerEvents: 'none' }}>
        <div
          ref={label}
          style={{
            visibility: 'hidden',
            fontSize: '18px',
            fontWeight: 800,
            color: '#d59bff', // the potion's purple, lighter so it reads on dark ground
            textShadow: '0 1px 3px rgba(0,0,0,0.9)',
          }}
        >
          -{damage}
        </div>
      </Html>
    </group>
  );
}
