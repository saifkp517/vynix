// The one body every player has, yours and everyone else's: a faceted
// blue ball (ballGeometry.ts). Its iron bands are what make its roll visible.
import { useEffect, useMemo, type RefObject } from 'react';
import { MeshLambertMaterial, Vector3, type Mesh } from 'three';
import { PLAYER_RADIUS } from '@/types/types';
import { BAND_HALF_WIDTH, buildBallGeometry, CLASSIC, PLATE } from './ballGeometry';
import { trackBlobShadow } from './BlobShadows';
import { litByOrbs } from './orbLight';

// One shape shared by every body; each has its own material, so each can flash.
const CLASSIC_BALL = buildBallGeometry(CLASSIC);
/** Its own soft light, so its facets show at night even with no orb lit. */
const FILL = 0.5;
/** Its own orb is right beside it: at full strength that side would turn all gold. */
const ORB_SHARE = 0.3;

/** Soft shadows where the bands meet the ball and the plates meet the bands,
 *  worked out from the position on the body, so they need no texture. */
function shadeSeams(material: MeshLambertMaterial) {
  const lit = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    lit.call(material, shader, renderer);
    shader.vertexShader = `varying vec3 vOnBall;\n${shader.vertexShader.replace(
      '#include <begin_vertex>', `#include <begin_vertex>\nvOnBall = position / ${PLAYER_RADIUS.toFixed(3)};`,
    )}`;
    shader.fragmentShader = `varying vec3 vOnBall;\n${shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      vec3 off = abs(vOnBall);
      float low = min(off.x, min(off.y, off.z));
      float mid = off.x + off.y + off.z - low - max(off.x, max(off.y, off.z));
      float high = length(vOnBall);
      float byBand = max(low - ${BAND_HALF_WIDTH.toFixed(3)}, 0.0) + max(high - 0.97, 0.0);
      float byPlate = max(mid - ${PLATE.half.toFixed(3)}, 0.0);
      diffuseColor.rgb *= (1.0 - 0.6 * exp(-byBand / 0.045))
        * (1.0 - 0.35 * exp(-byPlate / 0.03) * smoothstep(1.14, 1.09, high));`,
    )}`;
  };
  return material;
}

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

export function PlayerBall({ ref, y = 0, visible = true, deadRef, fill = FILL }: {
  ref?: RefObject<Mesh | null>;
  y?: number;
  visible?: boolean;
  /** For a body that stays visible when dead: no ground shadow while true. */
  deadRef?: RefObject<boolean>;
  /** How strongly it lights itself; 1 needs no other light. */
  fill?: number;
}) {
  const material = useMemo(() => shadeSeams(litByOrbs(new MeshLambertMaterial({ vertexColors: true }), ORB_SHARE, fill)), [fill]);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <mesh ref={ref} material={material} position={[0, y, 0]} visible={visible}>
      <primitive object={CLASSIC_BALL} attach="geometry" />
      <object3D ref={trackBlobShadow} userData={{ deadRef }} />
    </mesh>
  );
}
