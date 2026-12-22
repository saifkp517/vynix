// The one body every player has, yours and everyone else's: a sky-blue ball.
// The two dark bands are what make its roll visible.
import type { RefObject } from 'react';
import { Vector3, type Mesh, type MeshStandardMaterial } from 'three';
import { PLAYER_RADIUS } from '@/types/types';
import { trackBlobShadow } from './BlobShadows';

const SKIN = 'skyblue';
const BAND = '#1e5a8a';
const Y_AXIS = new Vector3(0, 1, 0);
const axis = new Vector3();

/** White while hit, back to the skin after. */
export function flashBall(ball: Mesh | null, on: boolean) {
  (ball?.material as MeshStandardMaterial | undefined)?.color.set(on ? 'white' : SKIN);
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
  return (
    <mesh ref={ref} position={[0, y, 0]} visible={visible}>
      <sphereGeometry args={[PLAYER_RADIUS]} />
      <meshStandardMaterial color={SKIN} />
      <mesh>
        <torusGeometry args={[PLAYER_RADIUS * 1.005, 0.07, 6, 28]} />
        <meshBasicMaterial color={BAND} />
      </mesh>
      <mesh rotation={[0, Math.PI / 2, 0]}>
        <torusGeometry args={[PLAYER_RADIUS * 1.005, 0.07, 6, 28]} />
        <meshBasicMaterial color={BAND} />
      </mesh>
      <object3D ref={trackBlobShadow} userData={{ deadRef }} />
    </mesh>
  );
}
