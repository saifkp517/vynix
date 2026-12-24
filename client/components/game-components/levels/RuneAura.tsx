// The orbs circling a player's ball, readable from far away. Two things at once:
//   how many: the lives they have stacked, one per hundred health (livesOf in shared/healthBar.ts).
//     The last one shrinks and dims as its hundred runs out: 130 health is a full orb and a small one
//   colour: their streak level. 1 dim blue, 2 yellow, 3 blazing white with sparks
// Unlit and fog-free, so they read through the fog. Two draw calls per ring.
import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { AdditiveBlending, Color, Group, IcosahedronGeometry, InstancedMesh, MeshBasicMaterial, Object3D, OctahedronGeometry, ShaderMaterial, SphereGeometry } from 'three';

import { useLevel } from '@/lib/levels';
import { GLOW_FRAGMENT, GLOW_VERTEX } from '../player/glowShader';
import { addOrbLight, removeOrbLight } from '../player/orbLight';
import { healthBar, livesOf } from '../../../../shared/healthBar';
import type { StreakLevel } from '../../../../shared/levels';

/** A ring holds this many; past that the next ring starts. Past the last ring no more are drawn. */
const PER_RING = 10;
const RINGS = [
  { radius: 1.95, tilt: 0.3, turn: 1 },
  { radius: 2.4, tilt: -0.55, turn: -1.2 },
  { radius: 2.85, tilt: 0.85, turn: 0.8 },
];
const SPARKS = 6;

const orbGeo = new IcosahedronGeometry(0.19, 1);
const sparkGeo = new OctahedronGeometry(0.08, 0);
const glowGeo = new SphereGeometry(1, 12, 8);
const auraGeo = new SphereGeometry(1, 16, 12);

const additive = (color: string, opacity: number) =>
  new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: AdditiveBlending, toneMapped: false, fog: false });

/** An orb's core. */
const hot = (color: string) => new MeshBasicMaterial({ color, toneMapped: false, fog: false });
const glow = (color: string, strength: number) =>
  new ShaderMaterial({
    uniforms: { color: { value: new Color(color) }, strength: { value: strength } },
    vertexShader: GLOW_VERTEX,
    fragmentShader: GLOW_FRAGMENT,
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });

/** Keep glowRadius under about 0.6: past that a full ring's glows merge and can't be counted. */
interface OrbLook { core: MeshBasicMaterial; glow: ShaderMaterial; glowRadius: number }

interface LevelLook {
  orb: OrbLook;
  /** Radians per second. */
  speed: number;
  /** What the orbs throw on the ground and trees; none at level 1. */
  light?: { color: string; radius: number; intensity: number };
  aura?: { material: MeshBasicMaterial; scale: number };
}

const LOOKS: Record<StreakLevel, LevelLook> = {
  1: { orb: { core: hot('#4673c4'), glow: glow('#2f66e0', 0.4), glowRadius: 0.4 }, speed: 0.8 },
  2: {
    orb: { core: hot('#ffe04a'), glow: glow('#ffb800', 0.7), glowRadius: 0.45 },
    speed: 1.4,
    light: { color: '#ffc400', radius: 9, intensity: 0.9 },
    aura: { material: additive('#ffc400', 0.1), scale: 1.35 },
  },
  3: {
    orb: { core: hot('#ffffff'), glow: glow('#cfdcff', 0.85), glowRadius: 0.58 },
    speed: 3.2,
    light: { color: '#e6eeff', radius: 16, intensity: 1.8 },
    aura: { material: additive('#dfe9ff', 0.1), scale: 1.6 },
  },
};
const sparkMat = additive('#ffffff', 1);

/** Size and brightness of an orb whose hundred is all but gone; a full one is 1. */
const LOW_SIZE = 0.28;
const LOW_SHADE = 0.45;

const dummy = new Object3D();
const shade = new Color();

/** `lastFill`, 0 to 1, is how much is left of the ring's last orb. */
function Ring({ count, lastFill, radius, tilt, speed, look }: { count: number; lastFill: number; radius: number; tilt: number; speed: number; look: OrbLook }) {
  const ref = useRef<Group>(null);
  const cores = useRef<InstancedMesh>(null);
  const glows = useRef<InstancedMesh>(null);
  useLayoutEffect(() => {
    if (!cores.current || !glows.current) return;
    cores.current.count = glows.current.count = count;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const fill = i === count - 1 ? lastFill : 1;
      const size = LOW_SIZE + (1 - LOW_SIZE) * fill;
      dummy.position.set(Math.cos(a) * radius, 0, Math.sin(a) * radius);
      dummy.rotation.set(0, a, Math.PI / 4);
      dummy.scale.setScalar(size);
      dummy.updateMatrix();
      cores.current.setMatrixAt(i, dummy.matrix);
      cores.current.setColorAt(i, shade.setScalar(LOW_SHADE + (1 - LOW_SHADE) * fill));
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(look.glowRadius * size);
      dummy.updateMatrix();
      glows.current.setMatrixAt(i, dummy.matrix);
    }
    if (cores.current.instanceColor) cores.current.instanceColor.needsUpdate = true;
    for (const mesh of [cores.current, glows.current]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }, [count, lastFill, radius, look]);
  useFrame((_, dt) => {
    if (ref.current) ref.current.rotation.y += speed * Math.min(dt, 0.1);
  });
  return (
    <group rotation={[tilt, 0, 0]}>
      <group ref={ref}>
        <instancedMesh ref={cores} args={[orbGeo, look.core, PER_RING]} />
        <instancedMesh ref={glows} args={[glowGeo, look.glow, PER_RING]} />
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
        <mesh key={i} geometry={sparkGeo} material={sparkMat} />
      ))}
    </group>
  );
}

/** The orbs' own light on the ground, so a levelled player out of mana (a dead orb) shows too. */
function RingLight({ color, radius, intensity }: { color: string; radius: number; intensity: number }) {
  const ref = useRef<Group>(null);
  useEffect(() => {
    if (!ref.current) return;
    const light = addOrbLight(ref.current, color, radius, intensity);
    return () => removeOrbLight(light);
  }, [color, radius, intensity]);
  return <group ref={ref} />;
}

/** Mount at the ball's centre. */
export const RuneAura: React.FC<{ playerId: string; health: number; hidden?: boolean }> = ({ playerId, health, hidden }) => {
  const level = useLevel(playerId);
  const lives = livesOf(health);
  if (lives < 1 || hidden) return null;
  const { orb, speed, light, aura } = LOOKS[level];
  return (
    <group>
      {light && <RingLight {...light} />}
      {RINGS.map(({ radius, tilt, turn }, i) => {
        const count = Math.min(PER_RING, lives - i * PER_RING);
        const last = lives <= (i + 1) * PER_RING;
        return count > 0 && <Ring key={i} count={count} lastFill={last ? healthBar(health).fill : 1} radius={radius} tilt={tilt} speed={speed * turn} look={orb} />;
      })}
      {aura && <mesh geometry={auraGeo} material={aura.material} scale={aura.scale} />}
      {level === 3 && <Sparks />}
    </group>
  );
};
