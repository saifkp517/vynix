// ForestGenerator.tsx
'use client';
import React, { useEffect, useRef, useState, useMemo, startTransition, RefObject } from 'react';
import { TreeVisual, TreeColliders } from '../obstacles/Tree';
import * as THREE from 'three';
import type { Vegetation } from '@/app/types/types';
import { useFrame } from '@react-three/fiber';
import { useIsTouch } from '@/hooks/useIsTouch';
import { getTreeRadius, getTreeRefreshDistance } from '@/lib/graphicsSettings';

interface ForestProps {
  vegetationPositions: Vegetation[];
  addObstacleRef: (ref: THREE.Mesh | null) => void;
  removeObstacleRef: (ref: THREE.Mesh) => void;
  getGroundHeight: (x: number, z: number) => number;
  playerCenterRef: RefObject<THREE.Vector3>;
}


// Main Forest component
export const Forest: React.FC<ForestProps> = ({
  vegetationPositions,
  addObstacleRef,
  removeObstacleRef,
  getGroundHeight,
  playerCenterRef
}) => {

  const [visibleVegetation, setVisibleVegetation] = useState<Map<string, Vegetation>>(new Map());
  const isTouch = useIsTouch();
  const radius = getTreeRadius(isTouch);
  // Read inside the debounced timeout / frame loop, so keep the latest value
  // in a ref instead of closing over a stale one.
  const radiusRef = useRef(radius);
  radiusRef.current = radius;
  const currentPosRef = useRef<[number, number, number]>([0, 0, 0]);

  const debounceTimeoutRef = useRef<NodeJS.Timeout | undefined>(undefined);

  const getVegetationId = (veg: Vegetation): string => {
    // Position + type only: the index is into the current visible list, which
    // shifts on every bubble rebuild and would give every tree a new id
    // (tearing down and re-adding the whole bubble, colliders included).
    return veg.id || `${veg.type}-${veg.position[0]}-${veg.position[1]}-${veg.position[2]}`;
  };

  const handleUpdateForest = (position: THREE.Vector3) => {
    currentPosRef.current = [position.x, position.y, position.z];

    if (debounceTimeoutRef.current) {
      clearTimeout(debounceTimeoutRef.current);
    }

    debounceTimeoutRef.current = setTimeout(() => {
      const RADIUS = radiusRef.current;
      const RADIUS_SQUARED = RADIUS * RADIUS;

      const visible = vegetationPositions.filter((veg: Vegetation) => {
        const dx = veg.position[0] - position.x;
        const dy = veg.position[1] - position.y;
        const dz = veg.position[2] - position.z;
        return (dx * dx + dy * dy + dz * dz) <= RADIUS_SQUARED;
      });

      // Not useTransition: inside the Canvas that is React Three Fiber's own React,
      // whose transitions crash Next's react-dom when a page update is waiting.
      startTransition(() => {
        setVisibleVegetation(prevMap => {
          // Create set of currently visible IDs
          const currentlyVisibleIds = new Set<string>();

          visible.forEach((veg: Vegetation) => {
            const vegId = getVegetationId(veg);
            currentlyVisibleIds.add(vegId);
          });

          // Start with the previous map to preserve existing entries
          const updatedMap = new Map(prevMap);

          // Remove trees that are no longer visible
          for (const [id] of prevMap) {
            if (!currentlyVisibleIds.has(id)) {
              updatedMap.delete(id);
            }
          }

          // Add new trees that weren't in the previous map
          visible.forEach((veg: Vegetation) => {
            const vegId = getVegetationId(veg);

            if (!prevMap.has(vegId)) {
              updatedMap.set(vegId, {
                ...veg,
                id: vegId
              });
            }
          });

          return updatedMap;
        });
      });
    }, 16); // ~60fps debounce
  };
  //generate forest initially
  const newCenterRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 0, 0));

  // Runs on mount and again if the radius changes (e.g. touch detection
  // resolving after the first render), rebuilding around the last centre.
  useEffect(() => {
    handleUpdateForest(newCenterRef.current.clone());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [radius])

  //update forest position as player moves
  const lastCheckRef = useRef(performance.now());

  useFrame(() => {
    if (!playerCenterRef.current) return;

    const now = performance.now();
    const checkInterval = 1000 / 60 * 50; // 5 frames ≈ 83.33ms
    const innerRadius = getTreeRefreshDistance(radiusRef.current);

    if (now - lastCheckRef.current >= checkInterval) {
      const distance = playerCenterRef.current.distanceTo(newCenterRef.current);

      if (distance > innerRadius) {
        newCenterRef.current.copy(playerCenterRef.current);
        handleUpdateForest(playerCenterRef.current);
      }

      lastCheckRef.current = now;
    }
  });
  // Convert Map to arrays for rendering
  const visibleTrees = useMemo((): Vegetation[] =>
    Array.from(visibleVegetation.values()).filter(v => v.type === 'tree'),
    [visibleVegetation]
  );

  return (
    <group name="forest">
      <TreeVisual
        positions={visibleTrees}
        getGroundHeight={getGroundHeight}
        showRoots={false} // aerial roots dropped: 12 extra instances per tree for little visual gain
        key="trees"
      />
      <TreeColliders
        positions={visibleTrees}
        addObstacleRef={addObstacleRef}
        removeObstacleRef={removeObstacleRef}
        getGroundHeight={getGroundHeight}
        key="colliders"
      />
    </group>
  );
};
