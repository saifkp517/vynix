// The one body every player has, yours and everyone else's: a faceted
// blue ball (ballGeometry.ts). The two dark grey straps are what make its roll visible.
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import { MeshLambertMaterial, Quaternion, Vector3, type Group, type Mesh } from 'three';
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
const turn = new Quaternion();

/** White while hit, back to the skin after. Glows, as the skin's colours are in the triangles. */
export function flashBall(ball: Mesh | null, on: boolean) {
  (ball?.material as MeshLambertMaterial | undefined)?.emissive.set(on ? 'white' : 'black');
}

// Diamond in metal bands: the ball never changes shape. A blow shifts all of it at
// once, by `offset` in world units, and it settles straight back without a wobble.
// Only the drawn ball: nothing collides with it.
const SETTLE_RATE = 11;
const MAX_KNOCK = 0.5;
const GLINT_S = 0.32;

interface Knock {
  offset: Vector3;
  glint: { value: number };
}
const knockOf = (ball: Mesh | null) => ball?.parent?.userData.knock as Knock | undefined;

/** Shifts the ball `amount` units along (x, y, z), any length. */
export function knockBall(ball: Mesh | null, x: number, y: number, z: number, amount: number) {
  const knock = knockOf(ball);
  const length = Math.hypot(x, y, z);
  if (!knock || length < 1e-6) return;
  knock.offset.addScaledVector(axis.set(x, y, z), amount / length).clampLength(0, MAX_KNOCK);
}
/** Runs a glint across the facets. */
export function glintBall(ball: Mesh | null) {
  const knock = knockOf(ball);
  if (knock) knock.glint.value = 0;
}
export const HIT_KNOCK = 0.38;
export const CAST_KICK = 0.2;
/** How far it sinks into the ground, touching down at `fallSpeed` units a second. */
export const landingSink = (fallSpeed: number) => Math.min(0.42, fallSpeed * 0.0075);
/** Slower landings than this don't show. */
export const MIN_LANDING_SPEED = 12;

/** Each facet flashes as the light passes the way it faces. `glint` runs 0 to 1. */
function withGlint(material: MeshLambertMaterial, glint: { value: number }) {
  const { onBeforeCompile, customProgramCacheKey } = material;
  material.onBeforeCompile = (shader, renderer) => {
    onBeforeCompile.call(material, shader, renderer);
    shader.uniforms.glint = glint;
    shader.fragmentShader = `uniform float glint;\n${shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      if (glint < 1.0) {
        float facing = dot(normal, normalize(vec3(0.8, 0.5, 0.3)));
        totalEmissiveRadiance += vec3(1.6, 2.1, 2.5) * smoothstep(0.28, 0.0, abs(facing - mix(-0.7, 1.2, glint)));
      }`,
    )}`;
  };
  const key = customProgramCacheKey.call(material);
  material.customProgramCacheKey = () => `${key}-glint`;
  return material;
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
  const knock = useMemo<Knock>(() => ({ offset: new Vector3(), glint: { value: 1 } }), []);
  const material = useMemo(
    () => withGlint(litByOrbs(new MeshLambertMaterial({ vertexColors: true }), ORB_SHARE, RIM), knock.glint),
    [knock],
  );
  useEffect(() => () => material.dispose(), [material]);
  const knockRef = useRef<Group>(null);
  useFrame((_, delta) => {
    const group = knockRef.current;
    if (!group) return;
    const dt = effectDelta(Math.min(delta, 0.1));
    if (knock.glint.value < 1) knock.glint.value = Math.min(1, knock.glint.value + dt / GLINT_S);
    const { offset } = knock;
    if (offset.lengthSq() === 0) return;
    // Drawn before it settles, so a blow shows in full on its first frame.
    group.position.copy(offset);
    if (group.parent) group.position.applyQuaternion(group.parent.getWorldQuaternion(turn).invert());
    group.position.y += y;
    offset.multiplyScalar(Math.exp(-SETTLE_RATE * dt));
    if (offset.lengthSq() < 1e-5) {
      offset.set(0, 0, 0);
      group.position.set(0, y, 0);
    }
  });
  return (
    // Its own group: the ball rolls inside it, so a knock keeps its direction.
    <group ref={knockRef} position={[0, y, 0]} userData={{ knock }}>
      <mesh ref={ref} material={material} visible={visible}>
        <primitive object={CLASSIC_BALL} attach="geometry" />
        <object3D ref={trackBlobShadow} userData={{ deadRef }} />
      </mesh>
    </group>
  );
}
