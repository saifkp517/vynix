// Traps. Our own, drawn so we can always find them: a glowing purple beacon
// on the ground at the centre (a spinning diamond over a short beam) and a ring
// showing the trigger radius, drawn on top of terrain and fog-free so a trap
// on a slope or behind a rise is still visible; faint while arming, bright once
// armed. Enemy traps: only a faint, depth-tested glow at the centre.
import React, { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { AdditiveBlending, DoubleSide, Group, MeshBasicMaterial } from 'three';

import { useTrapsStore, useTicker } from '@/lib/traps';
import { TRAP_COLOR, TRAP_TRIGGER_RADIUS } from '../../../../shared/traps';

const overlay = { transparent: true, depthWrite: false, depthTest: false, fog: false, toneMapped: false } as const;

const Beacon: React.FC<{ armed: boolean }> = ({ armed }) => {
  const gem = useRef<Group>(null);
  useFrame(({ clock }) => {
    const g = gem.current;
    if (!g) return;
    g.rotation.y = clock.elapsedTime * 2;
    g.position.y = 0.9 + Math.sin(clock.elapsedTime * 3) * 0.12;
  });
  const o = armed ? 1 : 0.35;
  return (
    <>
      {/* Beam from the ground */}
      <mesh position={[0, 0.6, 0]} renderOrder={10}>
        <cylinderGeometry args={[0.15, 0.45, 1.2, 10, 1, true]} />
        <meshBasicMaterial color={TRAP_COLOR} opacity={0.45 * o} blending={AdditiveBlending} side={DoubleSide} {...overlay} />
      </mesh>
      {/* Spinning diamond on top */}
      <group ref={gem}>
        <mesh renderOrder={11}>
          <octahedronGeometry args={[0.45, 0]} />
          <meshBasicMaterial color={TRAP_COLOR} opacity={0.95 * o} {...overlay} />
        </mesh>
        <mesh renderOrder={10} scale={1.8}>
          <octahedronGeometry args={[0.45, 0]} />
          <meshBasicMaterial color={TRAP_COLOR} opacity={0.25 * o} blending={AdditiveBlending} {...overlay} />
        </mesh>
      </group>
    </>
  );
};

/** Someone else's trap: a faint pulsing purple spot on the ground. Depth-tested and fogged, so it's subtle. */
const EnemyTrapGlow: React.FC<{ x: number; y: number; z: number }> = ({ x, y, z }) => {
  const mat = useRef<MeshBasicMaterial>(null);
  useFrame(({ clock }) => {
    if (mat.current) mat.current.opacity = 0.22 + Math.sin(clock.elapsedTime * 2) * 0.08;
  });
  return (
    <mesh position={[x, y + 0.1, z]} rotation={[-Math.PI / 2, 0, 0]}>
      <circleGeometry args={[1.3, 24]} />
      <meshBasicMaterial ref={mat} color={TRAP_COLOR} transparent opacity={0.22} depthWrite={false} blending={AdditiveBlending} side={DoubleSide} />
    </mesh>
  );
};

export const TrapMarkers: React.FC = () => {
  const traps = useTrapsStore((s) => s.traps);
  const enemyTraps = useTrapsStore((s) => s.enemyTraps);
  // Re-render while something is arming so it flips to "armed" on time.
  const now = Date.now();
  const arming = traps.some((t) => t.armedAt > now);
  useTicker(arming, 100);
  return (
    <>
      {enemyTraps.map((t) => <EnemyTrapGlow key={t.id} x={t.x} y={t.y} z={t.z} />)}
      {traps.map((t) => {
        const armed = t.armedAt <= now;
        return (
          <group key={t.id} position={[t.x, t.y + 0.1, t.z]}>
            <Beacon armed={armed} />
            <group rotation={[-Math.PI / 2, 0, 0]}>
              {/* Trigger radius: a solid band, drawn over the terrain so hills can't hide it */}
              <mesh renderOrder={9}>
                <ringGeometry args={[TRAP_TRIGGER_RADIUS - 0.5, TRAP_TRIGGER_RADIUS, 64]} />
                <meshBasicMaterial color={TRAP_COLOR} opacity={armed ? 0.55 : 0.2} side={DoubleSide} {...overlay} />
              </mesh>
              <mesh renderOrder={8}>
                <circleGeometry args={[TRAP_TRIGGER_RADIUS, 64]} />
                <meshBasicMaterial color={TRAP_COLOR} opacity={armed ? 0.08 : 0.03} side={DoubleSide} {...overlay} />
              </mesh>
            </group>
          </group>
        );
      })}
    </>
  );
};
