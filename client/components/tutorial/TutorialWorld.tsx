// What the tutorial adds to the scene: its clock, the beacon to walk to and the damage numbers of a slam.
import React, { useEffect, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { DoubleSide, Group } from 'three';

import type { TutorialRunner } from '@/lib/tutorial/runner';
import type { TutorialSim } from '@/lib/tutorial/sim';

const NUMBER_MS = 2500;
const BEACON_HEIGHT = 30;

interface Props {
  sim: TutorialSim;
  runner: TutorialRunner;
}

interface Floating {
  key: number;
  text: string;
  position: [number, number, number];
}

export default function TutorialWorld({ sim, runner }: Props) {
  const beacon = useRef<Group>(null);
  const [numbers, setNumbers] = useState<Floating[]>([]);

  useEffect(() => {
    runner.start();
    let next = 0;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const unsubscribe = sim.onGame((event) => {
      if (event.type !== 'stomp' || !event.hits.length) return;
      const added = event.hits.map((hit) => ({
        key: next++,
        text: String(hit.damage),
        position: [hit.position.x, hit.position.y + 2.5, hit.position.z] as [number, number, number],
      }));
      setNumbers((list) => [...list, ...added]);
      const timer = setTimeout(() => {
        timers.delete(timer);
        setNumbers((list) => list.filter((n) => !added.includes(n)));
      }, NUMBER_MS);
      timers.add(timer);
    });
    return () => {
      unsubscribe();
      timers.forEach(clearTimeout);
    };
  }, [sim, runner]);

  useFrame(({ clock }) => {
    runner.tick();
    const marker = runner.marker;
    if (!beacon.current) return;
    beacon.current.visible = !!marker;
    if (marker) {
      beacon.current.position.set(marker.x, marker.y, marker.z);
      beacon.current.scale.x = beacon.current.scale.z = 1 + Math.sin(clock.elapsedTime * 4) * 0.12;
    }
  });

  return (
    <>
      {/* Fog off: it marks where to go, so it has to be seen from anywhere. */}
      <group ref={beacon} visible={false}>
        <mesh position={[0, BEACON_HEIGHT / 2 - 2, 0]}>
          <cylinderGeometry args={[0.6, 0.6, BEACON_HEIGHT, 12, 1, true]} />
          <meshBasicMaterial color="#5eead4" transparent opacity={0.4} side={DoubleSide} depthWrite={false} fog={false} />
        </mesh>
      </group>
      {numbers.map((n) => (
        <Html key={n.key} position={n.position} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
          <span className="whitespace-nowrap text-2xl font-bold tabular-nums text-orange-300 [text-shadow:0_1px_4px_rgba(0,0,0,0.9)]">
            {n.text}
          </span>
        </Html>
      ))}
    </>
  );
}
