// The spawn shield: a pale bubble round a player who can't be hurt yet. Seen by
// everyone, so nobody wastes mana on them. Mount at the ball's centre.
import React from 'react';
import { DoubleSide, MeshBasicMaterial, SphereGeometry } from 'three';

import { useStatusStore } from '@/lib/status';
import { SPAWN_SHIELD_COLOR } from '../../../../shared/spawnShield';

const bubble = new SphereGeometry(2, 20, 14);
const material = new MeshBasicMaterial({
  color: SPAWN_SHIELD_COLOR, transparent: true, opacity: 0.28, side: DoubleSide, depthWrite: false, toneMapped: false, fog: false,
});

export const SpawnBubble: React.FC<{ playerId: string; hidden?: boolean }> = ({ playerId, hidden }) => {
  const on = useStatusStore((s) => !!s.shielded[playerId]);
  return on && !hidden ? <mesh geometry={bubble} material={material} /> : null;
};
