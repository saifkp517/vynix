// One player in a replay: the same body, shield, orb and auras as Opponent, but
// placed from the recording, so pausing, seeking and speed all just work.
import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import type { Group, Mesh } from "three";

import { DeathExplosion } from "@/components/game-components/opponents/DeathExplosion";
import { RuneAura } from "@/components/game-components/levels/RuneAura";
import { flashBall, PlayerBall, rollBall } from "@/components/game-components/player/PlayerBall";
import { WizardOrb } from "@/components/game-components/player/WizardOrb";
import { StomperBand } from "@/components/game-components/stomper/StomperBand";
import { PotionAura } from "@/components/game-components/potions/PotionAura";
import { SpawnBubble } from "@/components/game-components/status/SpawnBubble";
import { aimShield, ShieldArc } from "@/components/game-components/shield/ShieldArc";
import { HealGlow } from "@/components/game-components/status/HealGlow";
import { KingCrown } from "@/components/game-components/status/KingCrown";
import { HealthPips } from "@/components/game-components/HealthPips";
import { levelOf } from "@/lib/levels";
import { orbLevelFor } from "@/lib/mana";
import { poseAt, type Pose, type ReplayPlayer } from "@/lib/replay";
import { useStatusStore } from "@/lib/status";
import { PLAYER_HITBOX_Y_OFFSET, PLAYER_RADIUS } from "@/types/types";
import { healthBar } from "../../../shared/healthBar";
import { TEAM_COLOR } from "../../../shared/teams";
import { useReplayStore, type ReplayEngine } from "./engine";

const HIT_FLASH_MS = 120;
const healthColor = (h: number) => (h > 60 ? "#34d399" : h > 30 ? "#facc15" : "#f87171");

export function ReplayWizard({ player, engine, followed }: { player: ReplayPlayer; engine: ReplayEngine; followed: boolean }) {
  const { id, name, track } = player;
  const state = useReplayStore((s) => s.players[id]);
  const healing = useStatusStore((s) => !!s.healing[id]);
  const root = useRef<Group>(null);
  const shield = useRef<Group>(null);
  const orb = useRef<Group>(null);
  const body = useRef<Mesh>(null);
  const flashUntil = useRef(0);
  const pose = useRef<Pose>({ x: 0, y: 0, z: 0, ax: 0, ay: 0, az: 0 }).current;

  const hits = state?.hits ?? 0;
  useEffect(() => {
    if (hits) flashUntil.current = performance.now() + HIT_FLASH_MS;
  }, [hits]);

  useFrame(() => {
    if (!root.current) return;
    root.current.visible = poseAt(track, engine.time, pose);
    const { x: fromX, z: fromZ } = root.current.position;
    if (body.current) rollBall(body.current, pose.x - fromX, pose.z - fromZ);
    root.current.position.set(pose.x, pose.y - PLAYER_HITBOX_Y_OFFSET, pose.z);
    if (pose.ax || pose.az) {
      if (shield.current) aimShield(shield.current, { x: pose.ax, y: pose.ay, z: pose.az });
      if (orb.current) orb.current.rotation.y = Math.atan2(pose.ax, pose.az);
    }
    flashBall(body.current, performance.now() < flashUntil.current);
  });

  if (!state?.present) return null;
  const alive = !state.dead;
  return (
    <group ref={root}>
      {alive && (
        <>
          <PlayerBall ref={body} />
          <RuneAura playerId={id} health={state.health} />
          <PotionAura playerId={id} />
          <SpawnBubble playerId={id} />
          {healing && <HealGlow radius={PLAYER_RADIUS} />}
          <KingCrown playerId={id} />
          {state.role === "stomper" ? (
            <StomperBand />
          ) : (
            <group ref={orb}>
              <group position={[-1.9, 1, 0]}>
                <WizardOrb getLevel={() => orbLevelFor(id)} getStreak={() => levelOf(id)} />
              </group>
            </group>
          )}
          <Html center position={[0, 2.6, 0]} zIndexRange={[10, 0]} style={{ pointerEvents: "none" }}>
            <div className="flex flex-col items-center gap-0.5 whitespace-nowrap text-xs font-medium text-white [text-shadow:0_1px_3px_rgb(0_0_0/0.9)]">
              <span className={followed ? "text-emerald-300" : undefined} style={!followed && state.team ? { color: TEAM_COLOR[state.team] } : undefined}>{name}</span>
              <div className="relative">
                <div className="absolute inset-x-0 bottom-full mb-0.5 flex justify-center">
                  <HealthPips pips={healthBar(state.health).pips} color={healthColor(state.health)} size={4} />
                </div>
                <div className="h-1 w-12 overflow-hidden rounded-full bg-black/50">
                  <div className="h-full" style={{ width: `${healthBar(state.health).fill * 100}%`, background: healthColor(state.health) }} />
                </div>
              </div>
            </div>
          </Html>
        </>
      )}
      {state.dead && state.burst && <DeathExplosion radius={PLAYER_RADIUS} />}
      <group ref={shield}>
        <ShieldArc up={state.shield && alive} blockSeq={state.blocks} />
      </group>
    </group>
  );
}
