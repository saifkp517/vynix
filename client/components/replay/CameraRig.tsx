// The replay camera. Drag to look, wheel or pinch to zoom.
//   follow   - circles one player
//   shoulder - behind one player, looking where they aim
//   free     - flies: WASD, E/Q for up and down, Shift for faster
import { useEffect, useRef, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Vector3 } from "three";

import { setLocalPlayerPosition } from "@/lib/fireballs";
import { poseAt, type Pose } from "@/lib/replay";
import { terrainHeight } from "../../../shared/terrain";
import type { ReplayEngine } from "./engine";

export type CameraMode = "follow" | "shoulder" | "free";

const TURN_PER_PX = 0.004;
const MAX_PITCH = 1.5;
const FLY_SPEED = 35;
const FAST = 3;
const MIN_DISTANCE = 4;
const MAX_DISTANCE = 120;
const GROUND_CLEARANCE = 1;
const MOVE_KEYS = ["KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE", "ShiftLeft", "ShiftRight"];

const look = new Vector3();
const goal = new Vector3();

export function CameraRig({ engine, mode, targetId, focusRef }: {
  engine: ReplayEngine;
  mode: CameraMode;
  targetId: string | null;
  /** Kept at the camera, so terrain and trees load around it. */
  focusRef: RefObject<Vector3>;
}) {
  const { camera, gl } = useThree();
  const keys = useRef(new Set<string>()).current;
  const view = useRef({ yaw: 0.6, pitch: -0.45, distance: 18 }).current;
  const pose = useRef<Pose>({ x: 0, y: 0, z: 0, ax: 0, ay: 0, az: 1 }).current;

  useEffect(() => {
    const el = gl.domElement;
    const pointers = new Map<number, { x: number; y: number }>();
    const zoom = (factor: number) => {
      view.distance = Math.min(MAX_DISTANCE, Math.max(MIN_DISTANCE, view.distance * factor));
    };
    const spread = () => {
      const [a, b] = [...pointers.values()];
      return Math.hypot(a.x - b.x, a.y - b.y) || 1;
    };
    const down = (e: PointerEvent) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      el.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      const last = pointers.get(e.pointerId);
      if (!last) return;
      const before = pointers.size === 2 ? spread() : 0;
      const [dx, dy] = [e.clientX - last.x, e.clientY - last.y];
      last.x = e.clientX;
      last.y = e.clientY;
      if (before) return zoom(before / spread());
      view.yaw -= dx * TURN_PER_PX;
      view.pitch = Math.min(MAX_PITCH, Math.max(-MAX_PITCH, view.pitch - dy * TURN_PER_PX));
    };
    const up = (e: PointerEvent) => void pointers.delete(e.pointerId);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      zoom(Math.exp(e.deltaY * 0.001));
    };
    const key = (e: KeyboardEvent) => {
      if (e.type === "keyup") keys.delete(e.code);
      else if (MOVE_KEYS.includes(e.code) && !e.ctrlKey && !e.metaKey && !e.altKey) keys.add(e.code);
    };
    const blur = () => keys.clear();

    el.style.touchAction = "none";
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    window.addEventListener("blur", blur);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("wheel", wheel);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      window.removeEventListener("blur", blur);
    };
  }, [gl, keys, view]);

  // Flying starts from wherever the camera was looking.
  useEffect(() => {
    if (mode !== "free") return;
    camera.getWorldDirection(look);
    view.yaw = Math.atan2(look.x, look.z);
    view.pitch = Math.asin(Math.min(1, Math.max(-1, look.y)));
  }, [mode, camera, view]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.1);
    const target = engine.replay.players.find((p) => p.id === targetId);
    const found = !!target && poseAt(target.track, engine.time, pose);

    if (mode === "shoulder" && found && (pose.ax || pose.az)) {
      look.set(pose.ax, pose.ay, pose.az).normalize();
      goal.set(pose.x, pose.y + 1, pose.z).addScaledVector(look, -7);
      // Ease over the ten-a-second samples, but don't trail across the map on a respawn.
      if (camera.position.distanceTo(goal) > 30) camera.position.copy(goal);
      else camera.position.lerp(goal, 1 - Math.exp(-15 * dt));
    } else {
      look.set(Math.sin(view.yaw) * Math.cos(view.pitch), Math.sin(view.pitch), Math.cos(view.yaw) * Math.cos(view.pitch));
      if (mode !== "free" && found) {
        camera.position.set(pose.x, pose.y - 1, pose.z).addScaledVector(look, -view.distance);
      } else {
        const step = FLY_SPEED * dt * (keys.has("ShiftLeft") || keys.has("ShiftRight") ? FAST : 1);
        const axis = (plus: string, minus: string) => (keys.has(plus) ? step : 0) - (keys.has(minus) ? step : 0);
        const forward = axis("KeyW", "KeyS");
        const right = axis("KeyD", "KeyA");
        camera.position.addScaledVector(look, forward);
        camera.position.x -= Math.cos(view.yaw) * right;
        camera.position.z += Math.sin(view.yaw) * right;
        camera.position.y += axis("KeyE", "KeyQ");
      }
    }
    const floor = terrainHeight(camera.position.x, camera.position.z) + GROUND_CLEARANCE;
    if (camera.position.y < floor) camera.position.y = floor;
    camera.lookAt(goal.copy(camera.position).add(look));

    focusRef.current.copy(camera.position);
    setLocalPlayerPosition(camera.position.x, camera.position.y, camera.position.z);
  });

  return null;
}
