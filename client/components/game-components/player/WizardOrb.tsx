// The wizard's orb, for us and for opponents. It shows how much mana its owner
// has left (orbLevelOf in shared/mana.ts): golden and glowing when loaded,
// orange when medium, a small burnt-out grey when low, gone when they can't afford a fireball.
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { BackSide, BufferGeometry, Color, Float32BufferAttribute, Group, IcosahedronGeometry, Mesh, MeshBasicMaterial, ShaderMaterial } from 'three';

import type { OrbLevel } from '../../../../shared/mana';

// Told apart at a distance mostly by hue, not brightness alone. The halo is
// blended normally: an additive one disappears against the bright sky.
const LOOKS: Record<OrbLevel, { scale: number; core: Color; halo: Color; glow: number }> = {
  0: { scale: 0, core: new Color('#6f747d'), halo: new Color('#6f747d'), glow: 0 },
  1: { scale: 0.55, core: new Color('#6f747d'), halo: new Color('#6f747d'), glow: 0 },
  2: { scale: 0.8, core: new Color('#ff6a00'), halo: new Color('#e04800'), glow: 0.35 },
  3: { scale: 1, core: new Color('#ffdf80'), halo: new Color('#ffb52e'), glow: 0.75 },
};

/** A cut gem: each facet its own brightness, multiplied by the material's colour. */
function buildGem(): BufferGeometry {
  const gem = new IcosahedronGeometry(0.34, 1);
  const shades: number[] = [];
  for (let i = 0; i < gem.getAttribute('position').count; i += 3) {
    const n = Math.sin(i * 12.9898) * 43758.5453;
    const shade = 0.62 + 0.38 * (n - Math.floor(n));
    for (let k = 0; k < 9; k++) shades.push(shade);
  }
  gem.setAttribute('color', new Float32BufferAttribute(shades, 3));
  return gem;
}
const GEM = buildGem();

// The glow fades from the middle to nothing at its edge, instead of being a flat disc.
// Only its far side is drawn, so it sits behind the gem and doesn't wash it out.
const GLOW_VERTEX = /* glsl */ `
  varying vec3 vNormalView;
  varying vec3 vToEye;
  void main() {
    vec4 view = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalMatrix * normal;
    vToEye = -view.xyz;
    gl_Position = projectionMatrix * view;
  }
`;
const GLOW_FRAGMENT = /* glsl */ `
  uniform vec3 color;
  uniform float strength;
  varying vec3 vNormalView;
  varying vec3 vToEye;
  void main() {
    float facing = max(-dot(normalize(vNormalView), normalize(vToEye)), 0.0);
    gl_FragColor = vec4(color, strength * facing * facing);
    #include <colorspace_fragment>
  }
`;

/** How fast it eases to a new look, per second. */
const EASE = 10;

export function WizardOrb({ getLevel }: { getLevel: () => OrbLevel }) {
  const root = useRef<Group>(null);
  const core = useRef<Mesh>(null);
  const coreMat = useRef<MeshBasicMaterial>(null);
  const glowMat = useRef<ShaderMaterial>(null);
  const glowUniforms = useMemo(() => ({ color: { value: new Color('#ffb52e') }, strength: { value: 0.75 } }), []);

  useFrame((_, delta) => {
    if (!root.current || !core.current || !coreMat.current || !glowMat.current) return;
    const look = LOOKS[getLevel()];
    const k = 1 - Math.exp(-EASE * delta);
    const scale = root.current.scale.x + (look.scale - root.current.scale.x) * k;
    root.current.scale.setScalar(scale);
    root.current.visible = scale > 0.03;
    coreMat.current.color.lerp(look.core, k);
    const { color, strength } = glowMat.current.uniforms;
    color.value.lerp(look.halo, k);
    strength.value += (look.glow - strength.value) * k;
    core.current.rotation.y += delta * 2;
  });

  return (
    <group ref={root}>
      <mesh ref={core}>
        <primitive object={GEM} attach="geometry" />
        <meshBasicMaterial ref={coreMat} vertexColors color="#ffdf80" toneMapped={false} fog={false} />
      </mesh>
      <mesh>
        <sphereGeometry args={[0.8, 20, 14]} />
        <shaderMaterial
          ref={glowMat}
          uniforms={glowUniforms}
          vertexShader={GLOW_VERTEX}
          fragmentShader={GLOW_FRAGMENT}
          side={BackSide}
          transparent
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}
