// The 3D scene of an arena: ground and forest, the local player, everyone else
// and the effects. The match page and the tutorial draw the same one.
import React, { useCallback, useMemo } from 'react';
import { Canvas } from '@react-three/fiber';
import { PointerLockControls } from '@react-three/drei';
import { Mesh, SRGBColorSpace, Vector3 } from 'three';

import type { Vegetation } from '@/app/types/types';
import type { ArenaStage } from '@/hooks/useArenaStage';
import type { UseArenaSocket } from '@/hooks/useArenaSocket';
import { arenaSocket } from '@/lib/arenaSocket';
import { getAntialias, getGraphicsLevel, getRenderResolution, getViewDistance } from '@/lib/graphicsSettings';

import Player from './player/TPP';
import { ATMOSPHERE } from './elements/atmosphere';
import Ground, { useGroundHeight } from './ground/Ground';
import RemoteOpponents from './opponents/RemoteOpponents';
import HitImpact from './player/HitImpact';
import FireballRenderer from './fireball/FireballRenderer';
import StompRenderer from './stomper/StompRenderer';
import { PoisonNumbers } from './potions/PoisonNumbers';
import { PotionBoxes } from './potions/PotionBoxes';
import KillCam from './player/KillCam';

const RESOLUTION_SCALE = 1.0;
const FOV = 105;

interface Props {
  stage: ArenaStage;
  arena: UseArenaSocket;
  roomId: string;
  vegetationPositions: Vegetation[];
  /** False once there is something to click: PointerLockControls re-captures the mouse on any click. */
  captureMouse: boolean;
  /** Stop drawing and hold the last frame. */
  paused?: boolean;
  /** More things in the scene. */
  children?: React.ReactNode;
}

function useObstacles(stage: ArenaStage) {
  const { obstacles } = stage;
  const addObstacleRef = useCallback((ref: Mesh | null) => {
    if (ref && !obstacles.current.includes(ref)) {
      obstacles.current.push(ref);
    }
  }, [obstacles]);

  // Paired with addObstacleRef: without a way to remove a mesh, every
  // tree/rock that ever scrolled into view stayed in the obstacles array
  // forever — see useColliderRefs for the full story on why that happened
  // and why it silently only got worse as a session went on.
  const removeObstacleRef = useCallback((ref: Mesh) => {
    const index = obstacles.current.indexOf(ref);
    if (index !== -1) obstacles.current.splice(index, 1);
  }, [obstacles]);

  return { addObstacleRef, removeObstacleRef };
}

export default function ArenaScene({ stage, arena, roomId, vegetationPositions, captureMouse, paused = false, children }: Props) {
  const { playerDataRef, playerCenterRef, cameraDirectionRef, controlsRef, listenerRef, isTouch, handleComponentStatusChange } = stage;
  const { isPlayerDeadRef, pingRef } = arena;
  const { addObstacleRef, removeObstacleRef } = useObstacles(stage);

  const handlePlayerCenterUpdate = useCallback((center: Vector3, cameraDirection: Vector3) => {
    playerCenterRef.current = center.clone();
    cameraDirectionRef.current = cameraDirection.clone();
  }, [playerCenterRef, cameraDirectionRef]);

  const handleAllComponentsLoaded = useCallback(() => {
    console.log('All components loaded! Starting full scene actions...');
  }, []);

  // Memoized Components and Props
  const PlayerWithGroundHeight = useMemo(() => {
    const Component: React.FC<any> = (props) => {
      const getGroundHeight = useGroundHeight();
      return (
        <Player
          {...props}
          handlePlayerCenterUpdate={handlePlayerCenterUpdate}
          playerDeadRef={isPlayerDeadRef}
          playerCenterRef={playerCenterRef}
          controlsRef={controlsRef}
          pingRef={pingRef}
          getGroundHeight={getGroundHeight}
        />
      );
    };
    return React.memo(Component);
    // The refs never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handlePlayerCenterUpdate, roomId]);

  const dpr = useMemo(() => getRenderResolution(), []);
  const antialias = useMemo(() => getAntialias(), []);
  const viewDistance = useMemo(() => getViewDistance(getGraphicsLevel()), []);
  const groundProps = useMemo(() => ({
    playerCenterRef,
    addObstacleRef,
    removeObstacleRef,
    vegetationPositions,
    onComponentStatusChange: handleComponentStatusChange,
    onAllComponentsLoaded: handleAllComponentsLoaded,
  }), [playerCenterRef, addObstacleRef, removeObstacleRef, handleComponentStatusChange, handleAllComponentsLoaded, vegetationPositions]);

  const canvasWidth = Math.floor(window.innerWidth * RESOLUTION_SCALE);
  const canvasHeight = Math.floor(window.innerHeight * RESOLUTION_SCALE);
  const scaleTransform = 1 / RESOLUTION_SCALE;

  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
      <div style={{ width: `${canvasWidth}px`, height: `${canvasHeight}px`, transform: `scale(${scaleTransform})`, transformOrigin: 'center center' }}>
        <Canvas
          gl={{
            antialias,
            alpha: true,
            powerPreference: 'high-performance',
            preserveDrawingBuffer: false,
            failIfMajorPerformanceCaveat: false,
            outputColorSpace: SRGBColorSpace,
          }}
          dpr={dpr}
          frameloop={paused ? 'demand' : 'always'}
          style={{ width: `${canvasWidth}px`, height: `${canvasHeight}px`, imageRendering: antialias ? 'auto' : 'pixelated', background: ATMOSPHERE.fog }}
          camera={{ position: [0, 0.1, 0], fov: FOV, near: 0.1, far: viewDistance }}
        >
          <Ground {...groundProps}>
            {captureMouse && !isTouch && <PointerLockControls ref={controlsRef} />}
            <PlayerWithGroundHeight
              obstacles={stage.obstacles.current}
              listenerRef={listenerRef}
            />
            <RemoteOpponents
              smoothnessRef={arena.smoothnessRef}
              playerDataRef={playerDataRef}
              listenerRef={listenerRef}
              playerCenterRef={playerCenterRef}
              playerIds={arena.remotePlayerIds}
              snapshotRef={arena.remoteSnapshotRef}
              deathEvent={arena.remoteDeathEvent}
              hitEvent={arena.remoteHitEvent}
              abilityEvent={arena.remoteAbilityEvent}
              healthEvent={arena.remoteHealthEvent}
              setAudioRef={arena.setRemoteWalkAudioRef}
            />
            <KillCam
              isPlayerDead={isPlayerDeadRef}
              killerIdRef={arena.killerIdRef}
              playerDataRef={playerDataRef}
              controlsRef={controlsRef}
            />
            <HitImpact playerCenterRef={playerCenterRef} hitTriggerRef={arena.hitTriggerRef} />
            <FireballRenderer />
            <StompRenderer />
            <PotionBoxes
              positionOf={(id) => (id === arenaSocket().id ? playerCenterRef.current : playerDataRef.current[id]?.position)}
            />
            <PoisonNumbers snapshotRef={arena.remoteSnapshotRef} />
            {children}
          </Ground>
        </Canvas>
      </div>
    </div>
  );
}
