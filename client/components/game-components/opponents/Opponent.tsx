import { orbLevelFor } from '@/lib/mana';
import { flashBall, PlayerBall, rollBall } from '../player/PlayerBall';
import { levelOf } from '@/lib/levels';
import { WizardOrb } from '../player/WizardOrb';
import { StomperBand } from '../stomper/StomperBand';
import { useRoomStore } from '@/hooks/useRoomStore';
import { RefObject, useEffect, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { PositionalAudio, AudioListener, Group, Mesh, Vector3 } from 'three';
import { EventEmitter } from "events";
import { Html } from "@react-three/drei";

import { PLAYER_RADIUS } from "@/types/types";
import { createPositionalSound } from "@/lib/positionalSound";
import { DeathExplosion } from "./DeathExplosion"
import { aimShield, ShieldArc } from "../shield/ShieldArc";
import { RuneAura } from "../levels/RuneAura";
import { PotionAura } from "../potions/PotionAura";
import { HealGlow } from "../status/HealGlow";
import { KingCrown } from "../status/KingCrown";
import { useStatusStore } from "@/lib/status";
import { aimTargets } from "@/lib/aimAssist";
import { TEAMMATE_COLOR, useIsTeammate } from "@/lib/teams";
import { knownHealth } from "@/lib/playerHealth";
import { healthBar, livesOf } from "../../../../shared/healthBar";
import { HealthPips } from "../HealthPips";


// Whatever their health: bodies all look alike, so the bar's colour tells friend from enemy.
const ENEMY_COLOR = "#ff0000";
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
const OUT_OF_RANGE_Y = -10000;

interface Snapshot {
  position: Vector3;
  velocity: Vector3;
  cameraDirection: Vector3;
  time: number;
}

export const Opponent = ({
  position,
  velocity,
  getLatestSnapshot,
  deathEvent,
  hitEvent,
  abilityEvent,
  healthEvent,
  userId,
  listener,
  setAudioRef,
  localPlayerPositionRef
}: {
  position: () => Vector3 | null;
  velocity: () => Vector3 | null;
  smoothnessRef?: RefObject<number>;
  getLatestSnapshot: () => Snapshot | null;
  deathEvent: EventEmitter;
  hitEvent: EventEmitter;
  abilityEvent: EventEmitter;
  healthEvent: EventEmitter;
  userId: string;
  listener: AudioListener | undefined;
  setAudioRef?: (userId: string, audio: PositionalAudio) => void;
  localPlayerPositionRef: RefObject<Vector3>;
}) => {
  const group = useRef<Group>(null);
  const sphereRef = useRef<Mesh>(null);
  const currentPosition = useRef<Vector3>(new Vector3());
  const currentVelocity = useRef<Vector3>(new Vector3());
  const initializedRef = useRef(false);
  const soundRef = useRef<PositionalAudio | null>(null);

  const [visible, setVisible] = useState(true);
  const [dead, setDead] = useState(false);
  const [shieldUp, setShieldUp] = useState(false);
  const [blockSeq, setBlockSeq] = useState(0); // bumped to flash their shield
  const healing = useStatusStore((s) => !!s.healing[userId]);
  const stomper = useRoomStore((s) => s.players.find((p) => p.socketId === userId)?.role === 'stomper');
  const teammate = useIsTeammate(userId);
  const shieldGroupRef = useRef<Group>(null);
  const orbGroupRef = useRef<Group>(null);
  // Starts from what we last heard (full for a fresh spawn, which is also what a
  // respawn's re-mount reads), so a late joiner sees a player's stack at once.
  const [health, setHealth] = useState(() => knownHealth(userId));
  const { fill, pips } = healthBar(health);
  const barColor = teammate ? TEAMMATE_COLOR : ENEMY_COLOR;

  // Shield arc: shows when this player holds their shield up ('shieldChanged'
  // is broadcast roomwide on one shared emitter, so filter by id).
  useEffect(() => {
    const handleShieldChanged = (payload: { id: string; up: boolean }) => {
      if (payload.id !== userId) return;
      setShieldUp(payload.up);
    };

    const handleShieldHit = (payload: { id: string }) => {
      if (payload.id === userId) setBlockSeq((n) => n + 1);
    };

    abilityEvent.on('shieldChanged', handleShieldChanged);
    abilityEvent.on('shieldHit', handleShieldHit);
    return () => {
      abilityEvent.off('shieldHit', handleShieldHit);
      abilityEvent.off('shieldChanged', handleShieldChanged);
    };
  }, [abilityEvent, userId]);

  useEffect(() => () => { aimTargets.delete(userId); }, [userId]);

  //reset player to normal after death
  useEffect(() => {
    if (sphereRef.current && visible && !dead) {
      const material = sphereRef.current.material as any;
      flashBall(sphereRef.current, false);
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
    setHealth(knownHealth(userId)); // news that came between rendering and listening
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

      flashBall(sphereRef.current, true);

      hitFlashTimeoutRef.current = setTimeout(() => {
        flashBall(sphereRef.current, false);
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

  // Deliberately NOT registered as an obstacle. Players pass through each
  // other like grass: they don't block movement, they don't push the boom
  // camera in when someone walks behind you, and — the reason this came up —
  // Fireballs never test against client meshes: they detonate on the server
  // (FireballService), which tests the player capsule, terrain and trunks.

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
    } else if (initializedRef.current && !dead) {
      // Out of range: wait far below the map, where nothing is drawn or heard,
      // until the next snapshot places us afresh.
      currentPosition.current.set(0, OUT_OF_RANGE_Y, 0);
      currentVelocity.current.set(0, 0, 0);
      initializedRef.current = false;
      aimTargets.delete(userId);
    }

    // Expose the rendered (dead-reckoned) transform to touch aim assist; the
    // vectors are shared by reference, so this is a Map lookup per frame. Never
    // teammates: fireballs fly through them, so nothing should aim at them.
    if (initializedRef.current) {
      if (dead || teammate) aimTargets.delete(userId);
      else if (!aimTargets.has(userId)) {
        aimTargets.set(userId, { position: currentPosition.current, velocity: currentVelocity.current });
      }
    }

    if (localPlayerPos) {
      const distance = localPlayerPos.distanceTo(currentPosition.current);
      setVisible(distance <= 40);
    }

    if (group.current) {
      const { x: fromX, z: fromZ } = group.current.position;
      group.current.position.copy(currentPosition.current);

      if (currentVelocity.current.lengthSq() > MOVEMENT_THRESHOLD) {
        const angle = Math.atan2(currentVelocity.current.x, currentVelocity.current.z);
        group.current.rotation.y = angle;
        if (sphereRef.current) {
          rollBall(sphereRef.current, currentPosition.current.x - fromX, currentPosition.current.z - fromZ, angle);
        }
      }

      const aim = snap?.cameraDirection;
      if (aim && (aim.x !== 0 || aim.z !== 0)) {
        const facing = Math.atan2(aim.x, aim.z) - group.current.rotation.y;
        if (shieldGroupRef.current) aimShield(shieldGroupRef.current, aim, group.current.rotation.y);
        if (orbGroupRef.current) orbGroupRef.current.rotation.y = facing;
      }
    }
  });

  return (
    <group ref={group} position={[0, 0, 0]}>
      <PlayerBall ref={sphereRef} y={-1.5} visible={!dead} />
      <group position={[0, -1.5, 0]}>
        <RuneAura playerId={userId} lives={livesOf(health)} hidden={dead} />
        <PotionAura playerId={userId} hidden={dead} />
        {healing && !dead && <HealGlow radius={PLAYER_RADIUS} />}
        {!dead && <KingCrown playerId={userId} />}
        {stomper && !dead && <StomperBand />}
      </group>
      {dead && (
        <group position={[0, -1.5, 0]}>
          <DeathExplosion radius={PLAYER_RADIUS} />
        </group>
      )}
      {/* Own group so the shield follows the aim (up and down too), not the body's
          move-facing rotation (the server blocks by camera direction). */}
      <group ref={shieldGroupRef} position={[0, -1.5, 0]}>
        <ShieldArc up={shieldUp && !dead} blockSeq={blockSeq} />
      </group>
      {/* Their orb, hovering at the right shoulder of where they aim. Stompers have none. */}
      {!dead && !stomper && (
        <group ref={orbGroupRef}>
          <group position={[-1.9, -0.5, 0]}>
            <WizardOrb getLevel={() => orbLevelFor(userId)} getStreak={() => levelOf(userId)} />
          </group>
        </group>
      )}
      {visible && !dead && (
        <Html
          center
          distanceFactor={50}
          style={{
            padding: "2px 6px",
          }}
        >
          <div style={{ position: "relative" }}>
            {/* Out of the flow, so the bar stays where it is with or without pips. */}
            <div style={{ position: "absolute", bottom: "100%", left: 0, right: 0, marginBottom: "2px", display: "flex", justifyContent: "center" }}>
              <HealthPips pips={pips} color={barColor} size={5} />
            </div>
            <div
              style={{
                width: "48px",
                height: "5px",
                borderRadius: "999px",
                background: "rgba(255,255,255,0.15)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  height: "100%",
                  width: `${fill * 100}%`,
                  background: barColor,
                  transition: "width 150ms",
                }}
              />
            </div>
          </div>
        </Html>
      )}
    </group>
  );
};