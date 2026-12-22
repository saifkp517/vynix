// A soft round shadow on the ground under every player ball (ours, opponents',
// replays'): one instanced quad, so one draw call however many players, and no
// shadow maps. PlayerBall registers itself here.
//
// It lies on the terrain only, shrinking and fading with the ball's height, so
// it is gone for anyone up on a canopy: the drawn leaves are too lumpy to lay
// a flat shadow on, and one on the ground far below would belong to nobody.
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { useThree } from '@react-three/fiber';
import {
  Color, CustomBlending, DataTexture, DynamicDrawUsage, FogExp2, InstancedMesh, LinearFilter,
  MeshBasicMaterial, Object3D, OneFactor, OneMinusSrcColorFactor, PlaneGeometry, Vector3, ZeroFactor,
  type Camera, type Scene,
} from 'three';

import { PLAYER_RADIUS } from '@/types/types';
import { terrainHeight } from '../../../../shared/terrain';

/** More than a room holds. */
const CAPACITY = 64;
/** Half-width of the shadow of a ball on the ground. */
const RADIUS = 1.6 * PLAYER_RADIUS;
/** Height above the ground (bottom of the ball) at which the shadow is gone. */
const FADE_HEIGHT = 14;
/** How far above the ground the quad sits. */
const LIFT = 0.15;
/** Darkening at the centre, on screen. */
const STRENGTH = 0.5;

const sources = new Set<Object3D>();

/** Ref callback for an object at a ball's centre. `userData.deadRef` hides it while true. */
export function trackBlobShadow(anchor: Object3D | null) {
  if (!anchor) return;
  sources.add(anchor);
  return () => {
    sources.delete(anchor);
  };
}

const geometry = new PlaneGeometry(2, 2).rotateX(-Math.PI / 2);

/** How much to darken, fading out from the middle (linear light, hence the powers). */
function blobTexture(): DataTexture {
  const n = 64;
  const data = new Uint8Array(n * n * 4).fill(255);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const r = Math.min(1, Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) / (n / 2));
      const t = Math.max(0, (r - 0.2) / 0.8);
      const dark = 255 * (STRENGTH * (1 - t * t * (3 - 2 * t))) ** 2.2;
      data.fill(dark, (y * n + x) * 4, (y * n + x) * 4 + 3);
    }
  }
  const texture = new DataTexture(data, n, n);
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// Multiplies what is behind it by (1 - colour), so each instance's colour is its
// strength. Not fogged: that would darken towards the fog colour instead (the
// fade with distance is applied to the strength below).
const material = new MeshBasicMaterial({
  map: blobTexture(),
  transparent: true,
  depthWrite: false,
  toneMapped: false,
  fog: false,
  blending: CustomBlending,
  blendSrc: ZeroFactor,
  blendDst: OneMinusSrcColorFactor,
  // Leave the canvas's own alpha alone, or the page shows through the quad.
  blendSrcAlpha: ZeroFactor,
  blendDstAlpha: OneFactor,
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -2,
});

const dummy = new Object3D();
const color = new Color();
const position = new Vector3();
const normal = new Vector3();
const UP = new Vector3(0, 1, 0);

let mesh: InstancedMesh | null = null;
let count = 0;
let eye: Camera | null = null;
let fogDensity = 0;

const shown = (object: Object3D | null): boolean => {
  for (; object; object = object.parent) if (!object.visible) return false;
  return true;
};

function place(anchor: Object3D) {
  const deadRef = anchor.userData.deadRef as RefObject<boolean> | undefined;
  if (!mesh || !eye || count >= CAPACITY || deadRef?.current || !shown(anchor)) return;
  position.setFromMatrixPosition(anchor.matrixWorld);
  const { x, z } = position;
  const ground = terrainHeight(x, z);
  const height = Math.max(0, position.y - PLAYER_RADIUS - ground);
  // Also skips players parked far below the map while out of range.
  if (height >= FADE_HEIGHT || position.y < ground - 2) return;
  const near = 1 - height / FADE_HEIGHT;

  // Tilt to the slope; flat where the samples straddle a cliff.
  const gx = (terrainHeight(x + 1, z) - terrainHeight(x - 1, z)) / 2;
  const gz = (terrainHeight(x, z + 1) - terrainHeight(x, z - 1)) / 2;
  if (gx * gx + gz * gz > 1.5) normal.copy(UP);
  else normal.set(-gx, 1, -gz).normalize();

  dummy.position.set(x, ground + LIFT, z);
  dummy.quaternion.setFromUnitVectors(UP, normal);
  dummy.scale.setScalar(RADIUS * (0.5 + 0.5 * near));
  dummy.updateMatrix();
  mesh.setMatrixAt(count, dummy.matrix);

  const haze = fogDensity * eye.position.distanceTo(dummy.position);
  mesh.setColorAt(count, color.setScalar(near * near * Math.exp(-haze * haze)));
  count++;
}

/** Runs after everything has moved and before the instances are uploaded, so no frame of lag. */
function update(_renderer: unknown, scene: Scene, camera: Camera) {
  if (!mesh) return;
  count = 0;
  eye = camera;
  fogDensity = scene.fog instanceof FogExp2 ? scene.fog.density : 0;
  sources.forEach(place);
  mesh.count = count;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

export function BlobShadows() {
  const ref = useRef<InstancedMesh>(null);
  const scene = useThree((s) => s.scene);
  const args = useMemo(() => [geometry, material, CAPACITY] as const, []);

  useEffect(() => {
    const own = ref.current;
    if (!own) return;
    own.instanceMatrix.setUsage(DynamicDrawUsage);
    own.setColorAt(0, color.setScalar(0)); // allocate the colours before the first program compile
    mesh = own;
    const previous = scene.onBeforeRender;
    scene.onBeforeRender = update;
    return () => {
      scene.onBeforeRender = previous;
      mesh = null;
    };
  }, [scene]);

  // Not culled: instances move every frame.
  return <instancedMesh ref={ref} args={[...args]} count={0} frustumCulled={false} />;
}
