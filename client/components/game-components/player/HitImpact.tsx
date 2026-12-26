// Chips of diamond knocked off a ball that was hit, ours or an opponent's.
// One pooled InstancedMesh; nothing is allocated in the frame loop.
import { RefObject, useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { DynamicDrawUsage, InstancedMesh, Matrix4, MeshLambertMaterial, OctahedronGeometry, Quaternion, Vector3 } from 'three';

import { PLAYER_RADIUS, PLAYER_HITBOX_Y_OFFSET } from '@/types/types';
import type { HitTrigger } from '@/hooks/useArenaSocket';
import { effectDelta } from '@/lib/hitStop';

interface Props {
  playerCenterRef: RefObject<Vector3>;
  // Bumped by useArenaSocket on every 'hit'; drained in useFrame below.
  hitTriggerRef: RefObject<HitTrigger>;
}

const MAX_CHIPS = 48;
const CHIPS_PER_HIT = 8;
const LIFE_S = 0.7;
const GRAVITY = 22;

const chips = Array.from({ length: MAX_CHIPS }, () => ({
  age: LIFE_S, size: 0, spin: 0, position: new Vector3(), velocity: new Vector3(), axis: new Vector3(0, 1, 0),
}));
let next = 0;

const towards = new Vector3();
const centre = new Vector3();
const scale = new Vector3();
const rotation = new Quaternion();
const matrix = new Matrix4();
const HIDDEN = new Matrix4().makeScale(0, 0, 0);

/** Knocks chips off the side of the ball at `ball` that faces `source`. */
export function chipBall(ball: Vector3, source: { x: number; y: number; z: number }) {
  towards.set(source.x, source.y, source.z).sub(ball);
  if (towards.lengthSq() < 1e-6) towards.set(0, 1, 0);
  towards.normalize();
  for (let i = 0; i < CHIPS_PER_HIT; i++) {
    const chip = chips[next];
    next = (next + 1) % MAX_CHIPS;
    chip.age = Math.random() * 0.15;
    chip.size = 0.09 + Math.random() * 0.13;
    chip.spin = 10 + Math.random() * 18;
    chip.axis.randomDirection();
    chip.velocity.randomDirection().multiplyScalar(0.8).add(towards).multiplyScalar(4 + Math.random() * 5);
    chip.velocity.y += 3;
    chip.position.copy(ball).addScaledVector(towards, PLAYER_RADIUS);
  }
}

const HitImpact: React.FC<Props> = ({ playerCenterRef, hitTriggerRef }) => {
  const scene = useThree((s) => s.scene);
  const lastHitSeq = useRef(0);
  const mesh = useMemo(() => {
    const made = new InstancedMesh(
      new OctahedronGeometry(1, 0),
      new MeshLambertMaterial({ color: '#bfe6ff', emissive: '#4f9fd0', flatShading: true }),
      MAX_CHIPS,
    );
    made.instanceMatrix.setUsage(DynamicDrawUsage);
    made.frustumCulled = false;
    for (let i = 0; i < MAX_CHIPS; i++) made.setMatrixAt(i, HIDDEN);
    return made;
  }, []);

  useEffect(() => {
    scene.add(mesh);
    return () => {
      scene.remove(mesh);
      for (const chip of chips) chip.age = LIFE_S;
      mesh.geometry.dispose();
      (mesh.material as MeshLambertMaterial).dispose();
      mesh.dispose();
    };
  }, [scene, mesh]);

  useFrame((_, delta) => {
    // Drain the hit trigger: useArenaSocket bumps seq on each 'hit'.
    const trigger = hitTriggerRef.current;
    if (trigger && trigger.seq !== lastHitSeq.current) {
      lastHitSeq.current = trigger.seq;
      const eye = playerCenterRef.current;
      if (eye) chipBall(centre.set(eye.x, eye.y - PLAYER_HITBOX_Y_OFFSET, eye.z), trigger.rayOrigin);
    }

    const dt = effectDelta(Math.min(delta, 0.1));
    for (let i = 0; i < MAX_CHIPS; i++) {
      const chip = chips[i];
      if (chip.age < LIFE_S) chip.age += dt;
      if (chip.age >= LIFE_S) {
        mesh.setMatrixAt(i, HIDDEN);
        continue;
      }
      chip.velocity.y -= GRAVITY * dt;
      chip.position.addScaledVector(chip.velocity, dt);
      const size = chip.size * Math.min(1, 3 * (1 - chip.age / LIFE_S)); // whole until the end, then gone
      scale.set(size * 0.6, size * 1.5, size * 0.45);
      rotation.setFromAxisAngle(chip.axis, chip.spin * chip.age);
      mesh.setMatrixAt(i, matrix.compose(chip.position, rotation, scale));
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return null;
};

export default HitImpact;
