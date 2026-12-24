// The one body every player has, yours and everyone else's: a faceted
// blue ball (ballGeometry.ts). The two dark straps are what make its roll visible.
import { useEffect, useMemo, type RefObject } from 'react';
import { MeshLambertMaterial, Vector3, type Mesh } from 'three';
import { PLAYER_RADIUS } from '@/types/types';
import { buildBallGeometry, CLASSIC } from './ballGeometry';
import { trackBlobShadow } from './BlobShadows';
import { litByOrbs } from './orbLight';

// One shape shared by every body; each has its own material, so each can flash.
const CLASSIC_BALL = buildBallGeometry(CLASSIC);
/** Faint edge light, so a ball with no orb lit can still be made out up close at night. */
const RIM = '#3d5c96';
/** Its own orb is right beside it: at full strength the blue would turn gold. */
const ORB_SHARE = 0.1;
const Y_AXIS = new Vector3(0, 1, 0);
const axis = new Vector3();

/** White while hit, back to the skin after. Glows, as the skin's colours are in the triangles. */
export function flashBall(ball: Mesh | null, on: boolean) {
  (ball?.material as MeshLambertMaterial | undefined)?.emissive.set(on ? 'white' : 'black');
}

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
  return (
    <mesh ref={ref} material={material} position={[0, y, 0]} visible={visible}>
      <primitive object={CLASSIC_BALL} attach="geometry" />
      <object3D ref={trackBlobShadow} userData={{ deadRef }} />
    </mesh>
  );
}
