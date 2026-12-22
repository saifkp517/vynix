// Every potion box on the map: one unlit instanced cube, bobbing and spinning, and
// behind it one instanced soft disc in its colour for the glow. Two draw calls and no
// lights, however many boxes there are: potions must stay cheap.
import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { BoxGeometry, BufferAttribute, Color, DataTexture, InstancedMesh, LinearFilter, MeshBasicMaterial, Object3D, PlaneGeometry, Vector3 } from 'three';

import { pulledBoxes, usePotionsStore } from '@/lib/potions';
import { HEAL_AMOUNT, POTION_COLOR, type PotionBox } from '../../../../shared/potions';

/** More than a room can hold at once: 20 players dying together drop 13 each at most, and a few boxes are on the map. */
const CAPACITY = 512;
const SIZE = 1.1;
const BOB = 0.3;
/** Radians per second. */
const SPIN = 2;
/** Leans the cube, so its spin shows from every side. */
const TILT = 0.35;
const GLOW_SIZE = 4.5;
/** A box worth this much more than HEAL_AMOUNT (spilled from a stack) is drawn at the biggest size, MAX_SCALE times the usual. */
const BIG_BOX_EXTRA = 75;
const MAX_SCALE = 1.8;

/** Bigger boxes hold more: same instanced cube, just scaled. */
const sizeOf = (box: PotionBox): number =>
  box.amount === undefined ? 1 : Math.min(MAX_SCALE, Math.max(1, 1 + ((MAX_SCALE - 1) * (box.amount - HEAL_AMOUNT)) / BIG_BOX_EXTRA));

const geometry = new BoxGeometry(SIZE, SIZE, SIZE);
// Baked face shades, so an unlit cube still reads as a cube. BoxGeometry's
// faces in order: +x, -x, +y, -y, +z, -z, four corners each.
const SHADE = [0.75, 0.75, 1, 0.4, 0.55, 0.55];
geometry.setAttribute(
  'color',
  new BufferAttribute(new Float32Array(SHADE.flatMap((s) => Array(12).fill(s))), 3),
);
const material = new MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false });

/** A white disc fading out from the middle; each instance tints it. */
function glowTexture(): DataTexture {
  const n = 64;
  const data = new Uint8Array(n * n * 4).fill(255);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const r = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) / (n / 2);
      data[(y * n + x) * 4 + 3] = 255 * Math.max(0, 1 - r);
    }
  }
  const texture = new DataTexture(data, n, n);
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

const glowGeometry = new PlaneGeometry(GLOW_SIZE, GLOW_SIZE);
const glowMaterial = new MeshBasicMaterial({
  map: glowTexture(),
  transparent: true,
  depthWrite: false,
  toneMapped: false,
  fog: false,
});

const dummy = new Object3D();
const glow = new Object3D();
const color = new Color();
/** From a player's position (their eyes) down to the middle of their body. */
const BODY_BELOW_EYES = 1.5;

interface Props {
  /** Where a player is now, for the boxes they pull in. Without it, taken boxes just vanish. */
  positionOf?: (playerId: string) => Vector3 | null | undefined;
}

export const PotionBoxes: React.FC<Props> = ({ positionOf }) => {
  const ref = useRef<InstancedMesh>(null);
  const glowRef = useRef<InstancedMesh>(null);
  const all = usePotionsStore((s) => s.boxes);
  // A type this version doesn't know (a mana box in an old recording) has no colour: leave it out.
  const boxes = useMemo(() => all.filter((b) => b.type in POTION_COLOR), [all]);

  useLayoutEffect(() => {
    for (const mesh of [ref.current, glowRef.current]) {
      if (!mesh) continue;
      boxes.slice(0, CAPACITY).forEach((box, i) => mesh.setColorAt(i, color.set(POTION_COLOR[box.type])));
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }, [boxes]);

  useFrame(({ clock, camera }) => {
    const mesh = ref.current;
    const glowMesh = glowRef.current;
    if (!mesh || !glowMesh) return;

    /** Puts cube `i` where `dummy` is, and its glow just behind it, facing us. */
    const place = (i: number) => {
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      glow.position.copy(dummy.position).sub(camera.position).setLength(SIZE * dummy.scale.x).add(dummy.position);
      glow.quaternion.copy(camera.quaternion);
      glow.scale.copy(dummy.scale);
      glow.updateMatrix();
      glowMesh.setMatrixAt(i, glow.matrix);
    };

    let count = Math.min(boxes.length, CAPACITY);
    for (let i = 0; i < count; i++) {
      const box = boxes[i];
      // Each on its own beat, from where it lies.
      const t = clock.elapsedTime + box.x + box.z;
      dummy.position.set(box.x, box.y + Math.sin(t * 2) * BOB, box.z);
      dummy.rotation.set(TILT, t * SPIN, 0);
      dummy.scale.setScalar(sizeOf(box));
      place(i);
    }

    // Taken boxes, speeding up and shrinking on their way to the player.
    for (const { box, playerId, progress } of positionOf ? pulledBoxes() : []) {
      const to = positionOf?.(playerId);
      if (!to || count >= CAPACITY || !(box.type in POTION_COLOR)) continue;
      const along = progress * progress;
      dummy.position.set(
        box.x + (to.x - box.x) * along,
        box.y + (to.y - BODY_BELOW_EYES - box.y) * along,
        box.z + (to.z - box.z) * along,
      );
      dummy.scale.setScalar(sizeOf(box) * (1 - 0.7 * along));
      for (const m of [mesh, glowMesh]) {
        m.setColorAt(count, color.set(POTION_COLOR[box.type]));
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
      }
      place(count++);
    }

    mesh.count = glowMesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    glowMesh.instanceMatrix.needsUpdate = true;
  });

  // Not culled: the bounds of instances that come and go would have to be recomputed.
  return (
    <>
      <instancedMesh ref={ref} args={[geometry, material, CAPACITY]} count={0} frustumCulled={false} />
      <instancedMesh ref={glowRef} args={[glowGeometry, glowMaterial, CAPACITY]} count={0} frustumCulled={false} />
    </>
  );
};
