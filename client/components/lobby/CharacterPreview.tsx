"use client";

// The character on the home screen, drawn with the match's own meshes on
// one small canvas. Loaded on demand (CharacterStage), so three.js never holds
// up the page.

import { useEffect, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Euler, Quaternion, type Group, type Material, type Mesh } from "three";

import { PlayerBall } from "@/components/game-components/player/PlayerBall";
import { WizardOrb } from "@/components/game-components/player/WizardOrb";

/** Radians per second. */
const SPIN = 0.35;

// The straps as an X facing the camera; spinning starts from here.
const STRAPS_CROSSED = new Quaternion()
  .setFromEuler(new Euler(0, 0, Math.PI / 4))
  .multiply(new Quaternion().setFromEuler(new Euler(0, -Math.PI / 2, 0)));

/** Frees what the models hold on the GPU, including the meshes the match shares. */
function Character({ still }: { still: boolean }) {
  const size = useThree((s) => s.size);
  const root = useRef<Group>(null);
  const spin = useRef<Group>(null);

  // Pixels (the camera is orthographic at zoom 1). CharacterStage draws its ring
  // with the same numbers: radius min(41% of the height, 22% of the width), and
  // the ball's centre 1.36 radii above the bottom.
  const radius = Math.min(size.height * 0.41, size.width * 0.22);
  const y = -size.height / 2 + radius * 1.36;

  useFrame((_, delta) => {
    // A long gap (a hidden tab) must not turn into a jump.
    if (spin.current && !still) spin.current.rotation.y += Math.min(delta, 0.05) * SPIN;
  });

  useEffect(() => {
    const drawn = root.current;
    return () => {
      drawn?.traverse((object) => {
        const { geometry, material } = object as Mesh;
        geometry?.dispose();
        (material as Material | undefined)?.dispose();
      });
    };
  }, []);

  return (
    <group ref={root} position={[0, y, 0]} scale={radius}>
      {/* Tipped a little, to look down on it as the match's camera does. */}
      <group rotation={[0.2, 0, 0]}>
        <group ref={spin}>
          <group quaternion={STRAPS_CROSSED}>
            <PlayerBall />
          </group>
        </group>
      </group>
      <group position={[1.4, -0.35, 0.6]} scale={0.75}>
        <WizardOrb getLevel={() => 3} getStreak={() => 1} />
      </group>
    </group>
  );
}

/** False while the tab is hidden or `element` is off screen. */
function useSeen(element: React.RefObject<HTMLDivElement | null>) {
  const [seen, setSeen] = useState(true);
  useEffect(() => {
    let onScreen = true;
    const update = () => setSeen(onScreen && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      update();
    });
    if (element.current) observer.observe(element.current);
    document.addEventListener("visibilitychange", update);
    update();
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, [element]);
  return seen;
}

export default function CharacterPreview({ still }: { still: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const seen = useSeen(box);
  return (
    <div ref={box} className="h-full w-full">
      <Canvas
        orthographic
        camera={{ position: [0, 0, 1000], near: 1, far: 2000 }}
        dpr={[1, 1.5]}
        gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
        frameloop={!seen ? "never" : still ? "demand" : "always"}
        style={{ pointerEvents: "none" }}
      >
        <hemisphereLight args={["#dcecff", "#3d5240", 2]} />
        <directionalLight position={[0.6, 1.6, 1.4]} intensity={1.9} color="#fff3e2" />
        <Character still={still} />
      </Canvas>
    </div>
  );
}
