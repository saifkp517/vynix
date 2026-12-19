import { RefObject, useEffect, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { PositionalAudio, AudioListener, Group, Mesh, Vector3, Color } from 'three';
import { EventEmitter } from "events";
import { Html } from "@react-three/drei";

import { PLAYER_RADIUS } from "@/types/types";
import { createPositionalSound, retriggerPositionalSound } from "@/lib/positionalSound";
import OpponentGun from "./OpGun"
import { DeathExplosion } from "./DeathExplosion"
import { ShieldArc } from "../shield/ShieldArc";
import { aimTargets } from "@/lib/aimAssist";


const RED = new Color("red");
// Same thresholds as GameInfo's own HUD health bar (getHealthBarColor) —
// keep the two in sync if the thresholds ever change.
const getHealthBarColor = (health: number) => {
  if (health > 60) return "#34d399"; // emerald-400
  if (health > 30) return "#facc15"; // yellow-400
  return "#f87171"; // red-400
};
const MOVEMENT_THRESHOLD = 0.001; // Minimum speed to consider as moving
// How hard we pull the dead-reckoned position back toward the server's
// authoritative position each second. Motion itself is driven by
// continuously integrating velocity (smooth, self-propelled); this just
// bleeds off drift once a fresh snapshot arrives instead of snapping to it.
// Higher = corrects faster (more visible); lower = smoother (can lag behind
// the true position for longer).
const CORRECTION_RATE = 6;
// if the server hasn't sent anything for this long, stop trusting our own
// extrapolated velocity and just hold position instead of drifting away
const MAX_DEAD_RECKON_MS = 600;

interface Snapshot {
  position: Vector3;
  velocity: Vector3;
  cameraDirection: Vector3;
  time: number;
}

export const Opponent = ({
  position,
  velocity,
  cameraDirection,
  getLatestSnapshot,
  shootEvent,
  deathEvent,
  hitEvent,
  abilityEvent,
  healthEvent,
  userId,
  username,
  listener,
  setAudioRef,
  setShootAudioRef,
  localPlayerPositionRef
}: {
  position: () => Vector3 | null;
  velocity: () => Vector3 | null;
  cameraDirection: () => Vector3 | null;
  smoothnessRef?: RefObject<number>;
  getLatestSnapshot: () => Snapshot | null;
  shootEvent: EventEmitter;
  deathEvent: EventEmitter;
  hitEvent: EventEmitter;
  abilityEvent: EventEmitter;
  healthEvent: EventEmitter;
  userId: string;
  username: string;
  listener: AudioListener | undefined;
  setAudioRef?: (userId: string, audio: PositionalAudio) => void;
  setShootAudioRef?: (userId: string, audio: PositionalAudio) => void;
  localPlayerPositionRef: RefObject<Vector3>;
}) => {
  const group = useRef<Group>(null);
  const sphereRef = useRef<Mesh>(null);
  const currentPosition = useRef<Vector3>(new Vector3());
  const currentVelocity = useRef<Vector3>(new Vector3());
  const initializedRef = useRef(false);
  const soundRef = useRef<PositionalAudio | null>(null);
  const shootSoundRef = useRef<PositionalAudio | null>(null);

  const [visible, setVisible] = useState(true);
  const [dead, setDead] = useState(false);
  const [shieldUp, setShieldUp] = useState(false);
  const shieldGroupRef = useRef<Group>(null);
  // Defaults to full — matches spawn health, and a fresh mount is exactly
  // what happens on respawn (see removePlayer/addPlayer in RemoteOpponents).
  const [health, setHealth] = useState(100);

  // Shield arc: shows when this player holds their shield up ('shieldChanged'
  // is broadcast roomwide on one shared emitter, so filter by id).
  useEffect(() => {
    const handleShieldChanged = (payload: { id: string; up: boolean }) => {
      if (payload.id !== userId) return;
      setShieldUp(payload.up);
    };

    abilityEvent.on('shieldChanged', handleShieldChanged);
    return () => {
      abilityEvent.off('shieldChanged', handleShieldChanged);
    };
  }, [abilityEvent, userId]);

  useEffect(() => () => { aimTargets.delete(userId); }, [userId]);

  //reset player to normal after death
  useEffect(() => {
    if (sphereRef.current && visible && !dead) {
      const material = sphereRef.current.material as any;
      material.color.set(new Color("red"));
      material.opacity = 1;
      material.transparent = false;
    }
  }, [visible, dead]);

  //handle death animation
  useEffect(() => {
    // the death event is broadcast on one shared emitter for every opponent,
    // so it MUST be filtered by id — otherwise one kill blows up everybody.
    const handleDeath = (payload: { id: string }) => {
      if (payload?.id !== userId) return;
      setDead(true);
    };

    deathEvent.on("playDeathAnimation", handleDeath);
    return () => {
      deathEvent.off("playDeathAnimation", handleDeath);
    };
  }, [deathEvent, userId]);

  // Keeps the floating health bar in sync with the server's authoritative
  // health for this player (see CombatService's roomwide 'playerHealthChanged').
  useEffect(() => {
    const handleHealthChanged = (payload: { id: string; health: number }) => {
      if (payload.id !== userId) return;
      setHealth(payload.health);
    };

    healthEvent.on('healthChanged', handleHealthChanged);
    return () => {
      healthEvent.off('healthChanged', handleHealthChanged);
    };
  }, [healthEvent, userId]);

  // flash the sphere white when a bullet actually lands on this opponent
  const hitFlashTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const handleHitReaction = (payload: { id: string }) => {
      if (payload.id !== userId) return;
      if (dead || !sphereRef.current) return;

      if (hitFlashTimeoutRef.current) clearTimeout(hitFlashTimeoutRef.current);

      const material = sphereRef.current.material as any;
      material.color.set(new Color("white"));

      hitFlashTimeoutRef.current = setTimeout(() => {
        if (sphereRef.current) {
          (sphereRef.current.material as any).color.set(new Color("red"));
        }
      }, 120);
    };

    hitEvent.on("playerHitReaction", handleHitReaction);
    return () => {
      hitEvent.off("playerHitReaction", handleHitReaction);
      if (hitFlashTimeoutRef.current) clearTimeout(hitFlashTimeoutRef.current);
    };
  }, [hitEvent, userId, dead]);

  // Walk sound: positional, decays with distance, silent past the shared
  // MAX_DISTANCE threshold (see lib/positionalSound.ts). Loop/start/stop is
  // driven by 'playerWalking'/'playerStopped' socket events in RemoteOpponents.
  useEffect(() => {
    if (!listener || !sphereRef.current) return;

    const sound = createPositionalSound('walk', listener, { loop: true });
    sound.setPlaybackRate(2);
    sphereRef.current.add(sound);
    soundRef.current = sound;
    setAudioRef?.(userId, sound);

    return () => {
      sound.stop();
      sphereRef.current?.remove(sound);
      soundRef.current = null;
    };
  }, [listener, userId, setAudioRef]);

  // Shoot sound: positional one-shot, retriggered on every shot this
  // opponent fires, decaying with distance same as walk audio.
  useEffect(() => {
    if (!listener || !sphereRef.current) return;

    const sound = createPositionalSound('shoot', listener, { volume: 0.6 });
    sphereRef.current.add(sound);
    shootSoundRef.current = sound;
    setShootAudioRef?.(userId, sound);

    const handleShoot = (payload: { id: string }) => {
      if (payload.id !== userId) return;
      retriggerPositionalSound(sound);
    };

    shootEvent.on('playerShot', handleShoot);

    return () => {
      shootEvent.off('playerShot', handleShoot);
      sound.stop();
      sphereRef.current?.remove(sound);
      shootSoundRef.current = null;
    };
  }, [listener, userId, setShootAudioRef, shootEvent]);

  // Deliberately NOT registered as an obstacle. Players pass through each
  // other like grass: they don't block movement, they don't push the boom
  // camera in when someone walks behind you, and — the reason this came up —
  // shooting one no longer spawns Gun.tsx's orange impact particles, since
  // those only fire on a raycast hit against the shared `obstacles` array.
  // Hit registration is unaffected either way: it's server-side sphere
  // intersection (CombatService.handleShoot), never a client raycast.

  /** Dead reckoning: the opponent moves under its own steam every frame by
   * integrating its last known velocity, rather than snapping between
   * server positions. New packets don't teleport it — they just adjust
   * where it's extrapolated to be right now and nudge it there gently,
   * so motion always looks continuous no matter how the 150ms broadcast
   * tick jitters. */
  useFrame((_, delta) => {
    const snap = getLatestSnapshot();
    const localPlayerPos = localPlayerPositionRef.current;

    if (snap && !initializedRef.current) {
      // first data we've seen for this opponent: place it directly, no reckoning yet
      currentPosition.current.copy(snap.position);
      currentVelocity.current.copy(snap.velocity);
      initializedRef.current = true;
    } else if (snap) {
      const elapsedSec = Math.min(performance.now() - snap.time, MAX_DEAD_RECKON_MS) / 1000;
      const extrapolatedTarget = snap.position.clone().addScaledVector(snap.velocity, elapsedSec);

      // move on its own using the last known velocity
      currentPosition.current.addScaledVector(currentVelocity.current, delta);

      // bleed off any drift from our own extrapolation toward the truth
      const correction = Math.min(1, CORRECTION_RATE * delta);
      currentPosition.current.lerp(extrapolatedTarget, correction);
      currentVelocity.current.lerp(snap.velocity, correction);
    }

    // Expose the rendered (dead-reckoned) transform to touch aim assist; the
    // vectors are shared by reference, so this is a Map lookup per frame.
    if (initializedRef.current) {
      if (dead) aimTargets.delete(userId);
      else if (!aimTargets.has(userId)) {
        aimTargets.set(userId, { position: currentPosition.current, velocity: currentVelocity.current });
      }
    }

    if (localPlayerPos) {
      const distance = localPlayerPos.distanceTo(currentPosition.current);
      setVisible(distance <= 40);
    }

    if (group.current) {
      group.current.position.copy(currentPosition.current);

      if (currentVelocity.current.lengthSq() > MOVEMENT_THRESHOLD) {
        const angle = Math.atan2(currentVelocity.current.x, currentVelocity.current.z);
        group.current.rotation.y = angle;
      }

      const aim = snap?.cameraDirection;
      if (shieldGroupRef.current && aim && (aim.x !== 0 || aim.z !== 0)) {
        shieldGroupRef.current.rotation.y = Math.atan2(aim.x, aim.z) - group.current.rotation.y;
      }
    }
  });

  return (
    <group ref={group} position={[0, 0, 0]}>
      <mesh ref={sphereRef} position={[0, -1.5, 0]} visible={!dead}>
        <sphereGeometry args={[PLAYER_RADIUS]} />
        <meshStandardMaterial color={RED.getStyle()} />
      </mesh>
      {dead && (
        <group position={[0, -1.5, 0]}>
          <DeathExplosion radius={PLAYER_RADIUS} />
        </group>
      )}
      {/* Own group so the arc follows the aim direction, not the body's
          move-facing rotation (the server blocks by camera direction). */}
      <group ref={shieldGroupRef}>
        <ShieldArc up={shieldUp && !dead} />
      </group>
      {!dead && (
        <OpponentGun
          cameraDirection={cameraDirection || new Vector3(0, 0, 1)}
          shootEvent={shootEvent}
          userId={userId}
        />
      )}
      {visible && !dead && (
        <Html
          center
          distanceFactor={50}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            padding: "2px 6px",
            borderRadius: "4px",
            color: "white",
            fontSize: "12px",
          }}
        >
          <div
            style={{
              width: "48px",
              height: "5px",
              borderRadius: "999px",
              background: "rgba(255,255,255,0.15)",
              overflow: "hidden",
              marginBottom: "3px",
            }}
          >
            <div
              style={{
                height: "100%",
                width: `${Math.max(0, Math.min(100, health))}%`,
                background: getHealthBarColor(health),
                transition: "width 150ms, background-color 150ms",
              }}
            />
          </div>
          {username.startsWith("Guest") ? username.slice(0, 10) : username}
        </Html>
      )}
    </group>
  );
};