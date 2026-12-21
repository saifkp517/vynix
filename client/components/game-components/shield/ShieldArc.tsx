// The shield: a translucent dome, 120° across, in front of a player's body: what
// you see is what the server blocks. Shared by the local player (TPP) and remote
// players (Opponent); the parent group sits at the body's centre and is turned
// with aimShield, left/right and up/down.
import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Color, DoubleSide, Mesh, MeshBasicMaterial, SphereGeometry, type Object3D } from 'three';

import { PLAYER_RADIUS } from '@/types/types';

// Must match the server's SHIELD_HALF_ARC_RAD (combat.service.ts).
const HALF_ARC = Math.PI / 3;
const ARC_RADIUS = PLAYER_RADIUS + 1.2;
const FLASH_MS = 350;

export const SHIELD_COLOR = '#38bdf8';

const BASE_COLOR = new Color(SHIELD_COLOR);
const FLASH_COLOR = new Color('#ffffff');

/** Turns the shield's group to face `aim` (a world direction); `parentYaw` is its parent's own turn. */
export function aimShield(group: Object3D, aim: { x: number; y: number; z: number }, parentYaw = 0): void {
  const flat = Math.hypot(aim.x, aim.z);
  // Straight up or down has no heading: keep the last one.
  const yaw = flat > 1e-6 ? Math.atan2(aim.x, aim.z) - parentYaw : group.rotation.y;
  group.rotation.set(-Math.atan2(aim.y, flat), yaw, 0, 'YXZ');
}

interface ShieldArcProps {
  up: boolean;
  /** Bump to flash the arc (a shot was blocked). */
  blockSeq?: number;
}

export const ShieldArc: React.FC<ShieldArcProps> = ({ up, blockSeq = 0 }) => {
  const meshRef = useRef<Mesh>(null);
  const flashUntil = useRef(0);

  const geometry = useMemo(
    // A sphere's cap, tipped from its pole (+Y) to face local +Z.
    () => new SphereGeometry(ARC_RADIUS, 24, 10, 0, Math.PI * 2, 0, HALF_ARC).rotateX(Math.PI / 2),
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

  return <mesh ref={meshRef} geometry={geometry} material={material} visible={up} />;
};
