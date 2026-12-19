// The shield: a translucent 120° arc of curved wall in front of a player's
// body. Shared by the local player (TPP) and remote players (Opponent); the
// parent group is responsible for rotating it to face the aim direction.
// Local +Z is the centre of the arc, so rotation.y = atan2(facing.x, facing.z).
import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Color, CylinderGeometry, Mesh, MeshBasicMaterial, DoubleSide } from 'three';

import { PLAYER_RADIUS } from '@/types/types';

// Must match the server's SHIELD_HALF_ARC_RAD (combat.service.ts).
const HALF_ARC = Math.PI / 3;
const ARC_RADIUS = PLAYER_RADIUS + 1.2;
const ARC_HEIGHT = 3.2;
const FLASH_MS = 220;

const BASE_COLOR = new Color('#38bdf8');
const FLASH_COLOR = new Color('#ffffff');

interface ShieldArcProps {
  up: boolean;
  /** Bump to flash the arc (a shot was blocked). */
  blockSeq?: number;
}

export const ShieldArc: React.FC<ShieldArcProps> = ({ up, blockSeq = 0 }) => {
  const meshRef = useRef<Mesh>(null);
  const flashUntil = useRef(0);

  const geometry = useMemo(
    () => new CylinderGeometry(ARC_RADIUS, ARC_RADIUS, ARC_HEIGHT, 24, 1, true, -HALF_ARC, HALF_ARC * 2),
    [],
  );
  const material = useMemo(
    () =>
      new MeshBasicMaterial({
        color: BASE_COLOR,
        transparent: true,
        opacity: 0.28,
        side: DoubleSide,
        depthWrite: false,
      }),
    [],
  );

  useEffect(() => {
    if (blockSeq > 0) flashUntil.current = performance.now() + FLASH_MS;
  }, [blockSeq]);

  useEffect(() => () => {
    geometry.dispose();
    material.dispose();
  }, [geometry, material]);

  useFrame(() => {
    if (!up) return;
    const t = Math.max(0, (flashUntil.current - performance.now()) / FLASH_MS);
    material.opacity = 0.28 + t * 0.45;
    material.color.copy(BASE_COLOR).lerp(FLASH_COLOR, t);
  });

  // Same -1.5 offset as the body sphere, so the arc is centred on the body.
  return <mesh ref={meshRef} geometry={geometry} material={material} position={[0, -1.5, 0]} visible={up} />;
};
