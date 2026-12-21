// The wizard's orb, for us and for opponents. It shows how much mana its owner
// has left (orbLevelOf in shared/mana.ts): golden and glowing when loaded,
// orange when medium, a small burnt-out grey when low, gone when they can't afford a fireball.
import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Color, Group, Mesh, MeshBasicMaterial } from 'three';

import type { OrbLevel } from '../../../../shared/mana';

// Told apart at a distance mostly by hue, not brightness alone. The halo is
// blended normally: an additive one disappears against the bright sky.
const LOOKS: Record<OrbLevel, { scale: number; core: Color; halo: Color; glow: number }> = {
  0: { scale: 0, core: new Color('#6f747d'), halo: new Color('#6f747d'), glow: 0 },
  1: { scale: 0.55, core: new Color('#6f747d'), halo: new Color('#6f747d'), glow: 0 },
  2: { scale: 0.8, core: new Color('#ff6a00'), halo: new Color('#e04800'), glow: 0.35 },
  3: { scale: 1, core: new Color('#fff3b0'), halo: new Color('#ffb300'), glow: 0.6 },
};
/** How fast it eases to a new look, per second. */
const EASE = 10;

export function WizardOrb({ getLevel }: { getLevel: () => OrbLevel }) {
  const root = useRef<Group>(null);
  const core = useRef<Mesh>(null);
  const coreMat = useRef<MeshBasicMaterial>(null);
  const glowMat = useRef<MeshBasicMaterial>(null);

  useFrame((_, delta) => {
    if (!root.current || !core.current || !coreMat.current || !glowMat.current) return;
    const look = LOOKS[getLevel()];
    const k = 1 - Math.exp(-EASE * delta);
    const scale = root.current.scale.x + (look.scale - root.current.scale.x) * k;
    root.current.scale.setScalar(scale);
    root.current.visible = scale > 0.03;
    coreMat.current.color.lerp(look.core, k);
    glowMat.current.color.lerp(look.halo, k);
    glowMat.current.opacity += (look.glow - glowMat.current.opacity) * k;
    core.current.rotation.y += delta * 2;
  });

  return (
    <group ref={root}>
      <mesh ref={core}>
        <icosahedronGeometry args={[0.3, 1]} />
        <meshBasicMaterial ref={coreMat} color="#fff3b0" toneMapped={false} fog={false} />
      </mesh>
      <mesh scale={1.9}>
        <icosahedronGeometry args={[0.3, 1]} />
        <meshBasicMaterial ref={glowMat} color="#ffb300" transparent opacity={0.6} depthWrite={false} toneMapped={false} fog={false} />
      </mesh>
    </group>
  );
}
