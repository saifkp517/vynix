// The wizard's orb, for us and for opponents. It shows how much mana its owner
// has left (orbLevelOf in shared/mana.ts): golden and glowing when loaded,
// orange when medium, a small burnt-out grey when low, gone when they can't afford a fireball.
// Their streak level makes a charged orb bigger and brighter, and it lights the
// ground and trees around it (orbLight.ts), so a strong wizard shows from afar.
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { BufferGeometry, Color, CustomBlending, Float32BufferAttribute, Group, IcosahedronGeometry, Mesh, MeshBasicMaterial, OneFactor, PerspectiveCamera, ShaderMaterial, SrcAlphaFactor, Vector3 } from 'three';

import type { StreakLevel } from '../../../../shared/levels';
import type { OrbLevel } from '../../../../shared/mana';
import { GLOW_FRAGMENT, GLOW_VERTEX } from './glowShader';
import { addOrbLight, removeOrbLight, type OrbLight } from './orbLight';

// Mana is told by hue, not brightness alone, as the streak level is brightness too.
// `reach` is how far its light goes, in world units, and `light` how strong it is.
const LOOKS: Record<OrbLevel, { scale: number; core: Color; halo: Color; glow: number; reach: number; light: number }> = {
  0: { scale: 0, core: new Color('#6f747d'), halo: new Color('#6f747d'), glow: 0, reach: 0, light: 0 },
  1: { scale: 0.55, core: new Color('#6f747d'), halo: new Color('#6f747d'), glow: 0, reach: 0, light: 0 },
  2: { scale: 0.8, core: new Color('#ff6a00'), halo: new Color('#e04800'), glow: 0.4, reach: 8, light: 1.2 },
  3: { scale: 1, core: new Color('#fff2b0'), halo: new Color('#ffa51f'), glow: 0.8, reach: 14, light: 2.1 },
};

// What the streak level multiplies, for a charged orb. `far` widens the halo with
// distance (this much more at 200 units), so level 3 reads across the map.
const POWER: Record<StreakLevel, { halo: number; glow: number; reach: number; light: number; far: number }> = {
  1: { halo: 1, glow: 1, reach: 1, light: 1, far: 0.5 },
  2: { halo: 1.35, glow: 1.15, reach: 1.4, light: 1.2, far: 1.5 },
  3: { halo: 1.8, glow: 1.3, reach: 1.9, light: 1.45, far: 3 },
};

/** A cut gem: each facet its own brightness, multiplied by the material's colour. */
function buildGem(): BufferGeometry {
  const gem = new IcosahedronGeometry(0.34, 1);
  const shades: number[] = [];
  for (let i = 0; i < gem.getAttribute('position').count; i += 3) {
    const n = Math.sin(i * 12.9898) * 43758.5453;
    const shade = 0.84 + 0.16 * (n - Math.floor(n));
    for (let k = 0; k < 3; k++) shades.push(1, shade, shade ** 3); // duller facets are warmer
  }
  gem.setAttribute('color', new Float32BufferAttribute(shades, 3));
  return gem;
}
const GEM = buildGem();

/** How fast it eases to a new look, per second. */
const EASE = 10;

const orbAt = new Vector3();

export function WizardOrb({ getLevel, getStreak }: { getLevel: () => OrbLevel; getStreak: () => StreakLevel }) {
  const root = useRef<Group>(null);
  const core = useRef<Mesh>(null);
  const halo = useRef<Mesh>(null);
  const coreMat = useRef<MeshBasicMaterial>(null);
  const glowMat = useRef<ShaderMaterial>(null);
  const light = useRef<OrbLight | null>(null);
  const glowUniforms = useMemo(() => ({ color: { value: new Color('#ffa51f') }, strength: { value: 0.8 } }), []);

  useEffect(() => {
    if (!root.current) return;
    const own = addOrbLight(root.current, '#ffa51f');
    light.current = own;
    return () => removeOrbLight(own);
  }, []);

  useFrame(({ camera }, delta) => {
    if (!root.current || !core.current || !halo.current || !coreMat.current || !glowMat.current) return;
    const look = LOOKS[getLevel()];
    const power = POWER[getStreak()];
    const k = 1 - Math.exp(-EASE * delta);
    const scale = root.current.scale.x + (look.scale - root.current.scale.x) * k;
    root.current.scale.setScalar(scale);
    root.current.visible = scale > 0.03;
    coreMat.current.color.lerp(look.core, k);
    const { color, strength } = glowMat.current.uniforms;
    color.value.lerp(look.halo, k);
    strength.value += (look.glow * power.glow - strength.value) * k;
    // The menu's camera has no perspective, and its distance means nothing.
    const distance = !(camera instanceof PerspectiveCamera) ? 0 : orbAt.setFromMatrixPosition(root.current.matrixWorld).distanceTo(camera.position);
    halo.current.scale.setScalar(power.halo * (1 + power.far * Math.min(distance / 200, 1)));
    if (light.current) {
      light.current.color.lerp(look.halo, k);
      light.current.radius += (look.reach * power.reach - light.current.radius) * k;
      light.current.intensity += (look.light * power.light - light.current.intensity) * k;
    }
    core.current.rotation.y += delta * 2;
  });

  return (
    <group ref={root}>
      {/* Drawn after its glow (transparent, so it can be), which would wash its facets out. */}
      <mesh ref={core} renderOrder={1}>
        <primitive object={GEM} attach="geometry" />
        <meshBasicMaterial ref={coreMat} transparent vertexColors color="#fff2b0" toneMapped={false} fog={false} />
      </mesh>
      <mesh ref={halo}>
        <sphereGeometry args={[1.3, 24, 16]} />
        <shaderMaterial
          ref={glowMat}
          uniforms={glowUniforms}
          vertexShader={GLOW_VERTEX}
          fragmentShader={GLOW_FRAGMENT}
          // Additive, but with the true alpha: the menu's canvas is see-through,
          // and three's own AdditiveBlending cuts the faint edge off there.
          blending={CustomBlending}
          blendSrc={SrcAlphaFactor}
          blendDst={OneFactor}
          blendSrcAlpha={OneFactor}
          blendDstAlpha={OneFactor}
          transparent
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}
