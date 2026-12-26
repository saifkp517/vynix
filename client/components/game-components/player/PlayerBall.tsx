// The one body every player has, yours and everyone else's: a faceted
// blue ball (ballGeometry.ts). The two dark grey straps are what make its roll visible.
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import { MeshLambertMaterial, Vector3, type Group, type Mesh } from 'three';
import { PLAYER_RADIUS } from '@/types/types';
import { buildBallGeometry, CLASSIC } from './ballGeometry';
import { trackBlobShadow } from './BlobShadows';
import { litByOrbs } from './orbLight';
import { effectDelta } from '@/lib/hitStop';

// One shape shared by every body; each has its own material, so each can flash.
const CLASSIC_BALL = buildBallGeometry(CLASSIC);
/** Faint edge light, so a ball with no orb lit can still be made out up close at night. */
const RIM = 0.5;
/** Its own orb is right beside it: at full strength the blue would turn gold. */
const ORB_SHARE = 0.1;
const Y_AXIS = new Vector3(0, 1, 0);
const axis = new Vector3();

/** White while hit, back to the skin after. Glows, as the skin's colours are in the triangles. */
export function flashBall(ball: Mesh | null, on: boolean) {
  (ball?.material as MeshLambertMaterial | undefined)?.emissive.set(on ? 'white' : 'black');
}

// Squash and stretch: a loose spring on the ball's height. The width makes up for it,
// so the ball keeps its volume. Only the drawn ball: nothing collides with it.
const SPRING = 24;
const DAMPING = 0.35;
const MAX_SQUASH = 0.32;
/** Longest step the spring stays steady at. */
const SPRING_STEP_S = 1 / 120;

/** Pushes the ball's height: below 0 flattens it, above 0 stretches it. About 8 is a good knock. */
export function squashBall(ball: Mesh | null, push: number) {
  const spring = ball?.parent?.userData;
  if (spring) spring.speed = (spring.speed ?? 0) + push;
}
export const HIT_SQUASH = -9;
export const CAST_STRETCH = 6;
/** For touching down at `fallSpeed` units a second. */
export const landingSquash = (fallSpeed: number) => -Math.min(13, fallSpeed * 0.3);
/** Slower landings than this don't show. */
export const MIN_LANDING_SPEED = 12;

/** Roll the ball for a horizontal move of (dx, dz); `parentYaw` is its parent's rotation. */
export function rollBall(ball: Mesh, dx: number, dz: number, parentYaw = 0) {
  const distance = Math.hypot(dx, dz);
  if (distance < 1e-5) return;
  axis.set(dz / distance, 0, -dx / distance).applyAxisAngle(Y_AXIS, -parentYaw);
  ball.rotateOnWorldAxis(axis, distance / PLAYER_RADIUS);
}

export function PlayerBall({ ref, y = 0, visible = true, deadRef }: {
  ref?: RefObject<Mesh | null>;
  y?: number;
  visible?: boolean;
  /** For a body that stays visible when dead: no ground shadow while true. */
  deadRef?: RefObject<boolean>;
}) {
  const material = useMemo(() => litByOrbs(new MeshLambertMaterial({ vertexColors: true }), ORB_SHARE, RIM), []);
  useEffect(() => () => material.dispose(), [material]);
  const squashRef = useRef<Group>(null);
  useFrame((_, delta) => {
    const group = squashRef.current;
    if (!group) return;
    const spring = group.userData as { squash?: number; speed?: number };
    let { squash = 0, speed = 0 } = spring;
    if (squash === 0 && speed === 0) return;
    for (let left = effectDelta(Math.min(delta, 0.1)); left > 0; left -= SPRING_STEP_S) {
      const dt = Math.min(left, SPRING_STEP_S);
      speed -= (SPRING * SPRING * squash + 2 * DAMPING * SPRING * speed) * dt;
      squash = Math.max(-MAX_SQUASH, Math.min(MAX_SQUASH, squash + speed * dt));
    }
    if (Math.abs(squash) < 0.002 && Math.abs(speed) < 0.05) squash = speed = 0;
    spring.squash = squash;
    spring.speed = speed;
    const wide = 1 / Math.sqrt(1 + squash);
    group.scale.set(wide, 1 + squash, wide);
    group.position.y = y + squash * PLAYER_RADIUS; // keeps its foot on the ground
  });
  return (
    // Its own group: the ball rolls inside it, so the squash stays upright.
    <group ref={squashRef} position={[0, y, 0]}>
      <mesh ref={ref} material={material} visible={visible}>
        <primitive object={CLASSIC_BALL} attach="geometry" />
        <object3D ref={trackBlobShadow} userData={{ deadRef }} />
      </mesh>
    </group>
  );
}
