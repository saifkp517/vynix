// Every potion box on the map: one unlit instanced cube (one draw call), bobbing
// and turning. No lights, glows or transparency: potions must stay cheap.
import React, { useLayoutEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { BoxGeometry, BufferAttribute, Color, InstancedMesh, MeshBasicMaterial, Object3D } from 'three';

import { usePotionsStore } from '@/lib/potions';
import { POTION_COLOR } from '../../../../shared/potions';

/** More than a room can hold at once. */
const CAPACITY = 256;
const SIZE = 1.1;
const BOB = 0.3;

const geometry = new BoxGeometry(SIZE, SIZE, SIZE);
// Baked face shades, so an unlit cube still reads as a cube. BoxGeometry's
// faces in order: +x, -x, +y, -y, +z, -z, four corners each.
const SHADE = [0.75, 0.75, 1, 0.4, 0.55, 0.55];
geometry.setAttribute(
  'color',
  new BufferAttribute(new Float32Array(SHADE.flatMap((s) => Array(12).fill(s))), 3),
);
const material = new MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false });

const dummy = new Object3D();
const color = new Color();

export const PotionBoxes: React.FC = () => {
  const ref = useRef<InstancedMesh>(null);
  const boxes = usePotionsStore((s) => s.boxes);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    boxes.slice(0, CAPACITY).forEach((box, i) => mesh.setColorAt(i, color.set(POTION_COLOR[box.type])));
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [boxes]);

  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (!mesh) return;
    const count = Math.min(boxes.length, CAPACITY);
    mesh.count = count;
    for (let i = 0; i < count; i++) {
      const box = boxes[i];
      // Each on its own beat, from where it lies.
      const t = clock.elapsedTime + box.x + box.z;
      dummy.position.set(box.x, box.y + Math.sin(t * 2) * BOB, box.z);
      dummy.rotation.y = t;
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  // Not culled: the bounds of instances that come and go would have to be recomputed.
  return <instancedMesh ref={ref} args={[geometry, material, CAPACITY]} count={0} frustumCulled={false} />;
};
