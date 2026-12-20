// A player who is regenerating health: a pulsing green glow on their ball and a
// few green motes rising off it. Mount at the ball's centre. Unlit, additive
// and fog-free, like the other auras.
import React, { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { AdditiveBlending, Group, Mesh, MeshBasicMaterial, SphereGeometry } from 'three';

const MOTES = 5;
const sphere = new SphereGeometry(1, 12, 10);
const glowMat = new MeshBasicMaterial({
  color: '#4ade80', transparent: true, opacity: 0.25, depthWrite: false, blending: AdditiveBlending, toneMapped: false, fog: false,
});
const moteMat = new MeshBasicMaterial({
  color: '#bbf7d0', transparent: true, opacity: 0.9, depthWrite: false, blending: AdditiveBlending, toneMapped: false, fog: false,
});

export const HealGlow: React.FC<{ radius?: number }> = ({ radius = 1 }) => {
  const glow = useRef<Mesh>(null);
  const motes = useRef<Group>(null);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (glow.current) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 4);
      glow.current.scale.setScalar(radius * (1.2 + pulse * 0.25));
      glowMat.opacity = 0.15 + pulse * 0.2;
    }
    motes.current?.children.forEach((m, i) => {
      const phase = (t * 0.6 + i / MOTES) % 1; // 0 at the ball's base, 1 above its head
      const a = i * 2.4 + t * 1.2;
      m.position.set(Math.cos(a) * radius * 0.8, -radius * 0.6 + phase * radius * 3.2, Math.sin(a) * radius * 0.8);
      m.scale.setScalar(radius * 0.13 * (1 - phase * 0.7));
    });
  });

  return (
    <>
      <mesh ref={glow} geometry={sphere} material={glowMat} />
      <group ref={motes}>
        {Array.from({ length: MOTES }, (_, i) => (
          <mesh key={i} geometry={sphere} material={moteMat} />
        ))}
      </group>
    </>
  );
};
