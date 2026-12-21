// A gold crown on the king's ball (top of the scoreboard), ours or an
// opponent's. The only sign of who is king. Mount at the ball's centre.
import React, { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Group } from 'three';

import { useStatusStore } from '@/lib/status';

const GOLD = '#fbbf24';
const SPIKES = 6;

export const KingCrown: React.FC<{ playerId: string }> = ({ playerId }) => {
  const isKing = useStatusStore((s) => !!playerId && s.kingId === playerId);
  const ref = useRef<Group>(null);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    ref.current.rotation.y = clock.elapsedTime * 0.8;
    ref.current.position.y = 1.35 + Math.sin(clock.elapsedTime * 2) * 0.06;
  });
  if (!isKing) return null;
  return (
    <group ref={ref}>
      {/* Band */}
      <mesh>
        <cylinderGeometry args={[0.55, 0.6, 0.28, 18, 1, true]} />
        <meshStandardMaterial color={GOLD} metalness={0.8} roughness={0.25} emissive={GOLD} emissiveIntensity={0.35} side={2} />
      </mesh>
      {/* Points, each tipped with a small gem */}
      {Array.from({ length: SPIKES }, (_, i) => {
        const a = (i / SPIKES) * Math.PI * 2;
        const x = Math.sin(a) * 0.52;
        const z = Math.cos(a) * 0.52;
        return (
          <group key={i} position={[x, 0.3, z]}>
            <mesh>
              <coneGeometry args={[0.13, 0.34, 6]} />
              <meshStandardMaterial color={GOLD} metalness={0.8} roughness={0.25} emissive={GOLD} emissiveIntensity={0.35} />
            </mesh>
            <mesh position={[0, 0.2, 0]}>
              <sphereGeometry args={[0.06, 8, 6]} />
              <meshBasicMaterial color={i % 2 ? '#ef4444' : '#60a5fa'} toneMapped={false} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
};
