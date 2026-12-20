// The potion flasks on the map: a glowing round-bottomed flask per spot,
// big, bobbing and turning above a glowing disc on the ground (so it clearly
// hovers), hidden while it waits to refill. Unlit and fog-free so they can be
// spotted from a distance.
import React, { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { AdditiveBlending, CircleGeometry, CylinderGeometry, Group, Mesh, MeshBasicMaterial, SphereGeometry } from 'three';

import { usePotionsStore } from '@/lib/potions';
import { POTION_COLOR, POTION_FLOAT_HEIGHT, type PotionSpot, type PotionType } from '../../../../shared/potions';

/** Flasks are drawn this many times their modelled size. */
const FLASK_SCALE = 2.4;
const BOB = 0.45;

const bodyGeo = new SphereGeometry(0.45, 14, 10);
const neckGeo = new CylinderGeometry(0.14, 0.18, 0.4, 10);
const corkGeo = new CylinderGeometry(0.16, 0.16, 0.12, 10);
const glowGeo = new SphereGeometry(1, 12, 8);
const discGeo = new CircleGeometry(1, 28);

const corkMat = new MeshBasicMaterial({ color: '#8a5a2b', fog: false });
const glassMat = new MeshBasicMaterial({ color: '#e8f4ff', transparent: true, opacity: 0.5, fog: false });
const mats = Object.fromEntries(
  (Object.keys(POTION_COLOR) as PotionType[]).map((t) => [
    t,
    {
      liquid: new MeshBasicMaterial({ color: POTION_COLOR[t], toneMapped: false, fog: false }),
      glow: new MeshBasicMaterial({ color: POTION_COLOR[t], transparent: true, opacity: 0.25, depthWrite: false, blending: AdditiveBlending, toneMapped: false, fog: false }),
      disc: new MeshBasicMaterial({ color: POTION_COLOR[t], transparent: true, opacity: 0.35, depthWrite: false, blending: AdditiveBlending, toneMapped: false, fog: false }),
    },
  ]),
) as Record<PotionType, { liquid: MeshBasicMaterial; glow: MeshBasicMaterial; disc: MeshBasicMaterial }>;

const Flask: React.FC<{ spot: PotionSpot }> = ({ spot }) => {
  const ref = useRef<Group>(null);
  const disc = useRef<Mesh>(null);
  useFrame(({ clock }) => {
    const g = ref.current;
    if (!g) return;
    const t = clock.elapsedTime + spot.id;
    const bob = Math.sin(t * 1.6);
    g.position.y = spot.y + bob * BOB;
    g.rotation.y = t * 1.2;
    // The ground glow tightens and brightens as the flask dips toward it.
    if (disc.current) {
      disc.current.scale.setScalar(1.6 - bob * 0.25);
      (disc.current.material as MeshBasicMaterial).opacity = 0.3 - bob * 0.1;
    }
  });
  const m = mats[spot.type];
  // spot.y is the flask's resting height; the ground is POTION_FLOAT_HEIGHT below.
  return (
    <>
      <mesh ref={disc} geometry={discGeo} material={m.disc.clone()} position={[spot.x, spot.y - POTION_FLOAT_HEIGHT + 0.05, spot.z]} rotation={[-Math.PI / 2, 0, 0]} />
      <group ref={ref} position={[spot.x, spot.y, spot.z]} scale={FLASK_SCALE}>
        <mesh geometry={bodyGeo} material={m.liquid} />
        <mesh geometry={neckGeo} material={glassMat} position={[0, 0.55, 0]} />
        <mesh geometry={corkGeo} material={corkMat} position={[0, 0.8, 0]} />
        <mesh geometry={glowGeo} material={m.glow} scale={1.1} />
      </group>
    </>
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
