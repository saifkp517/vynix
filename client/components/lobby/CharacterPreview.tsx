"use client";

// The two characters on the home screen, drawn with the match's own meshes on
// one small canvas. Loaded on demand (CharacterStage), so three.js never holds
// up the page.

import { useEffect, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Color, Euler, Mesh, Quaternion, type Group, type Material, type MeshBasicMaterial } from "three";

import { PlayerBall } from "@/components/game-components/player/PlayerBall";
import { WizardOrb } from "@/components/game-components/player/WizardOrb";
import { StomperBand } from "@/components/game-components/stomper/StomperBand";
import { ROLES, type Role } from "../../../shared/roles";

/** Radians per second. */
const SPIN = 0.35;
/** How big and how bright the one not picked is. */
const OTHER_SCALE = 0.68;
const OTHER_SHADE = 0.55;

// The straps as an X facing the camera; spinning starts from here.
const STRAPS_CROSSED = new Quaternion()
  .setFromEuler(new Euler(0, 0, Math.PI / 4))
  .multiply(new Quaternion().setFromEuler(new Euler(0, -Math.PI / 2, 0)));

/** Darkens a model's own materials, remembering their colours. */
function shade(root: Group, amount: number) {
  root.traverse((object) => {
    const material = (object as Mesh).material as MeshBasicMaterial | undefined;
    if (!material?.color) return;
    material.userData.full ??= material.color.clone();
    material.color.copy(material.userData.full as Color).multiplyScalar(amount);
  });
}

function Character({ role, selected, still }: { role: Role; selected: boolean; still: boolean }) {
  const size = useThree((s) => s.size);
  const invalidate = useThree((s) => s.invalidate);
  const root = useRef<Group>(null);
  const body = useRef<Group>(null);
  const spin = useRef<Group>(null);
  // 1 picked, 0 not; eases between.
  const focus = useRef(selected ? 1 : 0);

  // Pixels (the camera is orthographic at zoom 1). CharacterStage draws its ring
  // with the same numbers: radius min(41% of the height, 33.5% of a column), and
  // the ball's centre 1.36 radii above the bottom.
  const radius = Math.min(size.height * 0.41, (size.width / 2) * 0.335);
  const x = (role === ROLES[0] ? -1 : 1) * (size.width / 4);
  const y = -size.height / 2 + radius * 1.36;

  const pose = () => {
    if (!root.current || !body.current) return;
    root.current.scale.setScalar(radius * (OTHER_SCALE + (1 - OTHER_SCALE) * focus.current));
    shade(body.current, OTHER_SHADE + (1 - OTHER_SHADE) * focus.current);
  };

  useFrame((_, delta) => {
    const target = selected ? 1 : 0;
    // A long gap (a hidden tab) must not turn into a jump.
    const step = Math.min(delta, 0.05);
    focus.current = still ? target : focus.current + (target - focus.current) * (1 - Math.exp(-14 * step));
    pose();
    if (spin.current && !still) spin.current.rotation.y += step * SPIN;
  });

  // Nothing animates for reduced motion, so ask for a frame when something changes.
  useEffect(() => {
    if (still) invalidate();
  }, [still, selected, radius, invalidate]);

  return (
    <group ref={root} position={[x, y, 0]}>
      {/* Tipped a little, to look down on them as the match's camera does. */}
      <group ref={body} rotation={[0.2, 0, 0]}>
        <group ref={spin}>
          <group quaternion={STRAPS_CROSSED}>
            <PlayerBall />
          </group>
        </group>
        {/* In the match the band stays level while the ball rolls under it. */}
        {role === "stomper" && <StomperBand />}
      </group>
      {role === "wizard" && (
        <group position={[1.4, -0.35, 0.6]} scale={0.75}>
          <WizardOrb getLevel={() => 3} getStreak={() => 1} />
        </group>
      )}
    </group>
  );
}

/** Frees what the models hold on the GPU, including the meshes the match shares. */
function Characters({ role, still }: { role: Role; still: boolean }) {
  const root = useRef<Group>(null);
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
    <group ref={root}>
      {ROLES.map((r) => (
        <Character key={r} role={r} selected={r === role} still={still} />
      ))}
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

export default function CharacterPreview({ role, still }: { role: Role; still: boolean }) {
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
        // Clicks are for the radio buttons underneath; R3F would otherwise take them.
        style={{ pointerEvents: "none" }}
      >
        <hemisphereLight args={["#dcecff", "#3d5240", 2]} />
        <directionalLight position={[0.6, 1.6, 1.4]} intensity={1.9} color="#fff3e2" />
        <Characters role={role} still={still} />
      </Canvas>
    </div>
  );
}
