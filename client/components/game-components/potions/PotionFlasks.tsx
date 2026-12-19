// The potion flasks on the map: a glowing round-bottomed flask per spot,
// bobbing and turning, hidden while it waits to refill. Unlit and fog-free so
// they can be spotted from a distance.
import React, { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { AdditiveBlending, CylinderGeometry, Group, MeshBasicMaterial, SphereGeometry } from 'three';

import { usePotionsStore } from '@/lib/potions';
import { POTION_COLOR, type PotionSpot, type PotionType } from '../../../../shared/potions';

const bodyGeo = new SphereGeometry(0.45, 14, 10);
const neckGeo = new CylinderGeometry(0.14, 0.18, 0.4, 10);
const corkGeo = new CylinderGeometry(0.16, 0.16, 0.12, 10);
const glowGeo = new SphereGeometry(1, 12, 8);

const corkMat = new MeshBasicMaterial({ color: '#8a5a2b', fog: false });
const glassMat = new MeshBasicMaterial({ color: '#e8f4ff', transparent: true, opacity: 0.5, fog: false });
const mats = Object.fromEntries(
  (Object.keys(POTION_COLOR) as PotionType[]).map((t) => [
    t,
    {
      liquid: new MeshBasicMaterial({ color: POTION_COLOR[t], toneMapped: false, fog: false }),
      glow: new MeshBasicMaterial({ color: POTION_COLOR[t], transparent: true, opacity: 0.25, depthWrite: false, blending: AdditiveBlending, toneMapped: false, fog: false }),
    },
  ]),
) as Record<PotionType, { liquid: MeshBasicMaterial; glow: MeshBasicMaterial }>;

const Flask: React.FC<{ spot: PotionSpot }> = ({ spot }) => {
  const ref = useRef<Group>(null);
  useFrame(({ clock }) => {
    const g = ref.current;
    if (!g) return;
    const t = clock.elapsedTime + spot.id;
    g.position.y = spot.y + Math.sin(t * 2) * 0.2;
    g.rotation.y = t * 1.2;
  });
  const m = mats[spot.type];
  return (
    <group ref={ref} position={[spot.x, spot.y, spot.z]}>
      <mesh geometry={bodyGeo} material={m.liquid} />
      <mesh geometry={neckGeo} material={glassMat} position={[0, 0.55, 0]} />
      <mesh geometry={corkGeo} material={corkMat} position={[0, 0.8, 0]} />
      <mesh geometry={glowGeo} material={m.glow} scale={1.1} />
    </group>
  );
};

export const PotionFlasks: React.FC = () => {
  const spots = usePotionsStore((s) => s.spots);
  return (
    <>
      {spots.filter((s) => s.available).map((s) => (
        <Flask key={s.id} spot={s} />
      ))}
    </>
  );
};
