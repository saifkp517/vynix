// Shows a player's streak level on their ball, readable from far away:
//   level 1: nothing
//   level 2: one slow ring of orange runes and a faint glow
//   level 3: two fast counter-rotating red rings, a red aura and rising sparks
// Unlit, additive and fog-free, so it reads through the fog. A handful of
// small meshes per levelled player; nothing is mounted at level 1.
import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { AdditiveBlending, Group, MeshBasicMaterial, OctahedronGeometry, SphereGeometry } from 'three';

import { useLevel } from '@/lib/levels';
import { LEVEL_FIREBALL_COLOR } from '../../../../shared/levels';

const RING_RADIUS = 1.7;
const RUNES = 8;
const SPARKS = 6;

const runeGeo = new OctahedronGeometry(0.16, 0);
const sparkGeo = new OctahedronGeometry(0.08, 0);
const auraGeo = new SphereGeometry(1, 16, 12);

const additive = (color: string, opacity: number) =>
  new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: AdditiveBlending, toneMapped: false, fog: false });

const MATS = {
  2: { rune: additive(LEVEL_FIREBALL_COLOR[2], 0.95), aura: additive(LEVEL_FIREBALL_COLOR[2], 0.12) },
  3: { rune: additive(LEVEL_FIREBALL_COLOR[3], 1), aura: additive(LEVEL_FIREBALL_COLOR[3], 0.22), spark: additive('#ffb070', 1) },
};

function Ring({ count, radius, tilt, speed, mat }: { count: number; radius: number; tilt: number; speed: number; mat: MeshBasicMaterial }) {
  const ref = useRef<Group>(null);
  const positions = useMemo(
    () => Array.from({ length: count }, (_, i) => {
      const a = (i / count) * Math.PI * 2;
      return [Math.cos(a) * radius, 0, Math.sin(a) * radius] as [number, number, number];
    }),
    [count, radius],
  );
  useFrame((_, dt) => {
    if (ref.current) ref.current.rotation.y += speed * Math.min(dt, 0.1);
  });
  return (
    <group rotation={[tilt, 0, 0]}>
      <group ref={ref}>
        {positions.map((p, i) => (
          <mesh key={i} geometry={runeGeo} material={mat} position={p} rotation={[0, (i / count) * Math.PI * 2, Math.PI / 4]} />
        ))}
      </group>
    </group>
  );
}

function Sparks() {
  const ref = useRef<Group>(null);
  useFrame(({ clock }) => {
    const g = ref.current;
    if (!g) return;
    const t = clock.elapsedTime;
    g.children.forEach((c, i) => {
      const phase = (t * 0.8 + i / SPARKS) % 1;
      const a = i * 2.4 + t * 0.5;
      c.position.set(Math.cos(a) * 1.1, -0.8 + phase * 2.6, Math.sin(a) * 1.1);
      c.scale.setScalar(1 - phase);
    });
  });
  return (
    <group ref={ref}>
      {Array.from({ length: SPARKS }, (_, i) => (
        <mesh key={i} geometry={sparkGeo} material={MATS[3].spark} />
      ))}
    </group>
  );
}

/** Mount at the ball's centre. */
export const RuneAura: React.FC<{ playerId: string; hidden?: boolean }> = ({ playerId, hidden }) => {
  const level = useLevel(playerId);
  if (level < 2 || hidden) return null;
  if (level === 2) {
    return (
      <group>
        <Ring count={RUNES} radius={RING_RADIUS} tilt={0.25} speed={1.2} mat={MATS[2].rune} />
        <mesh geometry={auraGeo} material={MATS[2].aura} scale={1.35} />
      </group>
    );
  }
  return (
    <group>
      <Ring count={RUNES + 2} radius={RING_RADIUS} tilt={0.35} speed={3.2} mat={MATS[3].rune} />
      <Ring count={RUNES} radius={RING_RADIUS * 0.8} tilt={-0.6} speed={-4.2} mat={MATS[3].rune} />
      <mesh geometry={auraGeo} material={MATS[3].aura} scale={1.6} />
      <Sparks />
    </group>
  );
};
