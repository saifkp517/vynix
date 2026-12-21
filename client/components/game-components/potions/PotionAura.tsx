// Potion effects on a player's ball, seen by everyone, as plain opaque shapes:
//   speed      - a yellow ring round the ball
//   poison     - a purple ring, tilted (their attacks poison)
//   invincible - a red wire cage round the whole ball
//   poisoned   - a small purple gem circling the player
// Mount at the ball's centre (inside the player's moving group).
import React, { useEffect, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Group, IcosahedronGeometry, MeshBasicMaterial, OctahedronGeometry, TorusGeometry } from 'three';

import { usePotionsStore } from '@/lib/potions';
import { EFFECT_COLOR, EFFECT_NAMES, type EffectName } from '../../../../shared/potions';

const ring = new TorusGeometry(1.45, 0.07, 6, 32);
const cage = new IcosahedronGeometry(1.75, 1);
const gem = new OctahedronGeometry(0.28);

const material = (effect: EffectName, wireframe = false) =>
  new MeshBasicMaterial({ color: EFFECT_COLOR[effect], wireframe, toneMapped: false, fog: false });
const materials = {
  speed: material('speed'),
  poison: material('poison'),
  invincible: material('invincible', true),
  poisoned: material('poisoned'),
};

export const PotionAura: React.FC<{ playerId: string; hidden?: boolean }> = ({ playerId, hidden }) => {
  const effects = usePotionsStore((s) => s.effects[playerId]);
  const spin = useRef<Group>(null);
  const now = Date.now();
  const on = Object.fromEntries(EFFECT_NAMES.map((e) => [e, (effects?.[e] ?? 0) > now])) as Record<EffectName, boolean>;

  // Re-render when an effect expires so it disappears without a server message.
  const [, force] = useState(0);
  useEffect(() => {
    const ends = Object.values(effects ?? {}).filter((t) => t > Date.now());
    if (!ends.length) return;
    const t = setTimeout(() => force((n) => n + 1), Math.min(...ends) - Date.now() + 50);
    return () => clearTimeout(t);
  });

  useFrame(({ clock }) => {
    if (spin.current) spin.current.rotation.y = clock.elapsedTime * 3;
  });

  if (hidden || !EFFECT_NAMES.some((e) => on[e])) return null;
  return (
    <group ref={spin}>
      {on.speed && <mesh geometry={ring} material={materials.speed} rotation={[Math.PI / 2, 0, 0]} />}
      {on.poison && <mesh geometry={ring} material={materials.poison} rotation={[Math.PI / 2 - 0.5, 0, 0]} />}
      {on.invincible && <mesh geometry={cage} material={materials.invincible} />}
      {on.poisoned && <mesh geometry={gem} material={materials.poisoned} position={[1.6, 1.2, 0]} />}
    </group>
  );
};
