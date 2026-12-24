"use client";

// The character on the home screen, drawn with the match's own meshes on
// one small canvas. Loaded on demand (CharacterStage), so three.js never holds
// up the page.

import { useEffect, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Matrix4, Quaternion, Vector3, type Group, type Material, type Mesh } from "three";

import { PlayerBall } from "@/components/game-components/player/PlayerBall";
import { WizardOrb } from "@/components/game-components/player/WizardOrb";

/** It sways either side of its best angle: radians each way, and radians per second of the cycle. */
const SWAY = 0.4;
const SWAY_SPEED = 0.6;

// A plate up front, a little right and high, with another below it.
const FRONT = new Vector3(0.33, 0.57, 0.75).normalize();
const SIDE = new Vector3(-0.38, 0.8, -0.46).cross(FRONT).normalize();
const POSE = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(SIDE, FRONT.clone().cross(SIDE), FRONT));
const ORB_AT = [1.4, -0.35, 0.6] as const;

/** Frees what the models hold on the GPU, including the meshes the match shares. */
function Character({ still, seen }: { still: boolean; seen: boolean }) {
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const root = useRef<Group>(null);
  const spin = useRef<Group>(null);
  const swayed = useRef(0);

  // Pixels (the camera is orthographic at zoom 1). CharacterStage draws its ring
  // with the same numbers: radius min(38% of the height, 22% of the width), and
  // the ball's centre 1.36 radii above the bottom.
  const radius = Math.min(size.height * 0.38, size.width * 0.22);
  const y = -size.height / 2 + radius * 1.36;

  useFrame((_, delta) => {
    // A long gap (a hidden tab) must not turn into a jump.
    if (!spin.current || still) return;
    swayed.current += Math.min(delta, 0.05) * SWAY_SPEED;
    spin.current.rotation.y = Math.sin(swayed.current) * SWAY;
  });

  // Standing still, nothing else asks for a frame when the canvas becomes visible.
  useEffect(() => invalidate(), [invalidate, seen, size]);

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
      <group ref={spin}>
        <group quaternion={POSE}>
          <PlayerBall fill={0.85} />
        </group>
      </group>
      {/* The orb's own light: the match's orb lights don't run here. */}
      <pointLight position={ORB_AT} color="#ff8a45" intensity={0.9} decay={0} distance={radius * 1.7} />
      <group position={ORB_AT} scale={0.75}>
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
        flat
        camera={{ position: [0, 0, 1000], near: 1, far: 2000 }}
        dpr={[1, 1.5]}
        gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
        frameloop={!seen ? "never" : still ? "demand" : "always"}
        style={{ pointerEvents: "none" }}
      >
        <Character still={still} seen={seen} />
      </Canvas>
    </div>
  );
}
