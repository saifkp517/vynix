"use client";

// The character on the home screen, drawn with the match's own meshes on
// one small canvas. Loaded on demand (CharacterStage), so three.js never holds
// up the page.

import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Matrix4, Quaternion, Vector3, type Group, type Material, type Mesh } from "three";

import { PlayerBall } from "@/components/game-components/player/PlayerBall";
import { WizardOrb } from "@/components/game-components/player/WizardOrb";

/** It sways either side of its best angle: radians each way, and radians per second of the cycle. */
const SWAY = 0.25;
const SWAY_SPEED = 0.6;

// The straps cross at the left; from there one runs over the front and one underneath.
const CROSSING = new Vector3(-0.93, -0.08, 0.36).normalize();
const UNDER = CROSSING.clone().cross(new Vector3(0, 0.4, 0.9)).normalize();
const POSE = new Quaternion().setFromRotationMatrix(
  new Matrix4().makeBasis(CROSSING, UNDER.clone().cross(CROSSING), UNDER),
);

/** How fast a ball let go of turns back to its pose; higher is faster. */
const RETURN_SPEED = 3;

/** A player turning the ball by hand. */
interface Drag {
  pointer: number | null;
  x: number;
  y: number;
  turned: Quaternion;
  /** Asks for a frame, for when the canvas only draws on demand. */
  redraw: () => void;
}
const UNTURNED = new Quaternion();
const step = new Quaternion();
const axis = new Vector3();

/** Frees what the models hold on the GPU, including the meshes the match shares. */
function Character({ still, seen, drag }: { still: boolean; seen: boolean; drag: RefObject<Drag> }) {
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const root = useRef<Group>(null);
  const hand = useRef<Group>(null);
  const spin = useRef<Group>(null);
  const swayed = useRef(0);

  // Pixels (the camera is orthographic at zoom 1). CharacterStage places its
  // drawing and the drag area with the same numbers: radius min(41% of the height, 22% of the width), and
  // the ball's centre 1.36 radii above the bottom.
  const radius = Math.min(size.height * 0.41, size.width * 0.22);
  const y = -size.height / 2 + radius * 1.36;

  useFrame((_, delta) => {
    if (!spin.current || !hand.current) return;
    const seconds = Math.min(delta, 0.05); // a long gap (a hidden tab) must not turn into a jump
    const { pointer, turned } = drag.current;
    if (pointer === null && turned.angleTo(UNTURNED) > 0.001) {
      turned.slerp(UNTURNED, 1 - Math.exp(-RETURN_SPEED * seconds));
      invalidate();
    }
    hand.current.quaternion.copy(turned);
    if (still || pointer !== null) return;
    swayed.current += seconds * SWAY_SPEED;
    spin.current.rotation.y = Math.sin(swayed.current) * SWAY;
  });

  useEffect(() => {
    drag.current.redraw = () => invalidate();
  }, [drag, invalidate]);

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
      <group ref={hand}>
        <group ref={spin}>
          <group quaternion={POSE}>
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
  const drag = useRef<Drag>({ pointer: null, x: 0, y: 0, turned: new Quaternion(), redraw: () => {} });

  const grab = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || drag.current.pointer !== null) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    Object.assign(drag.current, { pointer: e.pointerId, x: e.clientX, y: e.clientY });
  };
  const turn = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d.pointer !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    const moved = Math.hypot(dx, dy);
    if (!moved) return;
    // The surface follows the pointer: one radius of travel is one radian.
    step.setFromAxisAngle(axis.set(dy / moved, dx / moved, 0), moved / (e.currentTarget.offsetWidth / 2));
    d.turned.premultiply(step).normalize();
    Object.assign(d, { x: e.clientX, y: e.clientY });
    d.redraw();
  };
  const release = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current.pointer !== e.pointerId) return;
    drag.current.pointer = null;
    drag.current.redraw();
  };

  return (
    <div ref={box} className="relative h-full w-full">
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
        <Character still={still} seen={seen} drag={drag} />
      </Canvas>
      {/* Over the ball only, so the rest of the stage still scrolls and clicks. */}
      <div
        className="pointer-events-auto absolute left-1/2 h-[calc(var(--r)*2.2)] w-[calc(var(--r)*2.2)] -translate-x-1/2 cursor-grab touch-none select-none rounded-full active:cursor-grabbing [bottom:calc(var(--r)*0.26)]"
        onPointerDown={grab}
        onPointerMove={turn}
        onPointerUp={release}
        onPointerCancel={release}
        onLostPointerCapture={release}
      />
    </div>
  );
}
