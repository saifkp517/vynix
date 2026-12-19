// The hand-placed box compounds (walls + crates): one InstancedMesh per
// (kind, theme) for drawing, and invisible box colliders for movement, standing
// on top, the camera boom and bullet raycasts.
//
// Rendering is deliberately cheap for phones: one shared unit-cube geometry,
// one MeshLambertMaterial per (kind, theme), no textures, no shadows. All five
// compounds are always drawn (about 140 instances in ten draw calls), while the
// colliders are only mounted for compounds near the player.
'use client';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import type { BoxKind, Compound, CompoundBox, CompoundTheme } from '../../../../shared/compounds';
import { useColliderRefs } from './useColliderRef';

// Plain colors per theme. Walls are the darker tone, crates the lighter one.
const PALETTE: Record<CompoundTheme, Record<BoxKind, string>> = {
  crate_yard: { wall: '#7a4f28', crate: '#b8864a' }, // plank fence / crate wood
  stone_ruins: { wall: '#85888a', crate: '#a9aaa0' }, // cut stone / rubble
  log_fort: { wall: '#5e3d22', crate: '#8c6a40' }, // stripped logs
  watchtower: { wall: '#6f5f4b', crate: '#a08a68' }, // timber and planks
  collapsed_fort: { wall: '#6d6963', crate: '#8f7b62' }, // weathered stone and beams
};

// A compound's colliders are mounted while the player is within this distance
// of its center, and dropped again past the larger one (hysteresis).
const COLLIDER_MOUNT_DISTANCE = 120;
const COLLIDER_DROP_DISTANCE = 150;

const groupKey = (kind: BoxKind, theme: CompoundTheme) => `${kind}:${theme}`;

// A little per-instance brightness variation so a wall reads as many pieces
// instead of one flat slab. Deterministic from the box position.
function shade(box: CompoundBox): number {
  const n = Math.sin(box.center[0] * 12.9898 + box.center[2] * 78.233) * 43758.5453;
  return 0.84 + (n - Math.floor(n)) * 0.16;
}

interface CompoundsProps {
  compounds: Compound[];
  addObstacleRef: (ref: THREE.Mesh | null) => void;
  removeObstacleRef: (ref: THREE.Mesh) => void;
  playerCenterRef: React.RefObject<THREE.Vector3>;
}

export const Compounds: React.FC<CompoundsProps> = ({ compounds, addObstacleRef, removeObstacleRef, playerCenterRef }) => {
  // Shared by every instanced mesh and every collider (colliders scale it to
  // the box size, which checkCollision's box test and three's raycaster both honour).
  const unitBox = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  const materials = useMemo(() => {
    const map = new Map<string, THREE.MeshLambertMaterial>();
    for (const theme of Object.keys(PALETTE) as CompoundTheme[]) {
      for (const kind of ['wall', 'crate'] as BoxKind[]) {
        // The scene is lit mostly by a dim ambient light, which leaves a plain
        // Lambert box near-black under the fog; a little self-illumination in
        // the same hue keeps each theme readable at a distance.
        map.set(
          groupKey(kind, theme),
          new THREE.MeshLambertMaterial({ color: PALETTE[theme][kind], emissive: PALETTE[theme][kind], emissiveIntensity: 0.35 }),
        );
      }
    }
    return map;
  }, []);
  const colliderMaterial = useMemo(() => new THREE.MeshBasicMaterial({ visible: false }), []);

  // Boxes grouped by (kind, theme) for instancing.
  const groups = useMemo(() => {
    const byKey = new Map<string, CompoundBox[]>();
    for (const compound of compounds) {
      for (const box of compound.boxes) {
        const key = groupKey(box.kind, box.theme);
        let list = byKey.get(key);
        if (!list) byKey.set(key, (list = []));
        list.push(box);
      }
    }
    return [...byKey.entries()];
  }, [compounds]);

  // Which compounds currently have colliders mounted.
  const [active, setActive] = useState<Set<string>>(new Set());
  const lastCheck = useRef(0);
  useFrame(() => {
    const player = playerCenterRef.current;
    if (!player) return;
    const now = performance.now();
    if (now - lastCheck.current < 250) return;
    lastCheck.current = now;

    const next = new Set<string>();
    for (const c of compounds) {
      const dist = Math.hypot(player.x - c.center[0], player.z - c.center[1]);
      const limit = active.has(c.id) ? COLLIDER_DROP_DISTANCE : COLLIDER_MOUNT_DISTANCE;
      if (dist <= limit) next.add(c.id);
    }
    if (next.size !== active.size || [...next].some((id) => !active.has(id))) setActive(next);
  });

  return (
    <group name="compounds">
      {groups.map(([key, boxes]) => (
        <BoxInstances key={key} boxes={boxes} geometry={unitBox} material={materials.get(key)!} />
      ))}
      {compounds
        .filter((c) => active.has(c.id))
        .map((c) => (
          <CompoundColliders
            key={c.id}
            compound={c}
            geometry={unitBox}
            material={colliderMaterial}
            addObstacleRef={addObstacleRef}
            removeObstacleRef={removeObstacleRef}
          />
        ))}
    </group>
  );
};

const BoxInstances: React.FC<{ boxes: CompoundBox[]; geometry: THREE.BufferGeometry; material: THREE.Material }> = ({
  boxes,
  geometry,
  material,
}) => {
  const ref = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    boxes.forEach((box, i) => {
      dummy.position.set(...box.center);
      dummy.rotation.set(0, box.rotationY, 0);
      dummy.scale.set(...box.size);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      const s = shade(box);
      mesh.setColorAt(i, color.setRGB(s, s, s));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    // Frustum culling uses the instances' real extent, not the unit cube's.
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
  }, [boxes]);

  return <instancedMesh ref={ref} args={[geometry, material, boxes.length]} />;
};

const CompoundColliders: React.FC<{
  compound: Compound;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  addObstacleRef: (ref: THREE.Mesh | null) => void;
  removeObstacleRef: (ref: THREE.Mesh) => void;
}> = ({ compound, geometry, material, addObstacleRef, removeObstacleRef }) => {
  // Stable per-box ref callbacks so unmounting a compound really removes its
  // meshes from the obstacle list (see useColliderRefs).
  const getRefCallback = useColliderRefs(addObstacleRef, removeObstacleRef);
  const groupRef = useRef<THREE.Group>(null);

  // Colliders are read through matrixWorld the moment they register; make sure
  // it is current before the next frame instead of waiting for a render.
  useEffect(() => {
    groupRef.current?.updateMatrixWorld(true);
  }, []);

  return (
    <group ref={groupRef}>
      {compound.boxes.map((box, i) => (
        <mesh
          key={i}
          name="compound-box"
          ref={getRefCallback(`${compound.id}-${i}`)}
          geometry={geometry}
          material={material}
          position={box.center}
          rotation={[0, box.rotationY, 0]}
          scale={box.size}
          frustumCulled={false}
        />
      ))}
    </group>
  );
};
