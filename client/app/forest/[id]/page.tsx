'use client'

import React, { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import { Canvas } from '@react-three/fiber';
import { Vector3, Mesh, SRGBColorSpace, AudioListener } from 'three';
import { PointerLockControls, Stats } from '@react-three/drei';
import { useParams, useRouter } from 'next/navigation';

import type { Vegetation } from '../../types/types';


import { useWhyDidYouUpdate } from '@/lib/utils';
import socket from '@/lib/socket';
import { useRoomStore } from '@/hooks/useRoomStore';
import { useArenaSocket } from '@/hooks/useArenaSocket';


import Player from '@/components/game-components/player/TPP';
import Ground, { useGroundHeight } from '@/components/game-components/ground/Ground';
import { Compounds } from '@/components/game-components/obstacles/Compounds';
import { fetchCompounds, setCompounds as storeCompounds } from '@/lib/compounds';
import type { Compound } from '../../../../shared/compounds';
import GameInfo from '@/components/game-components/gameInfo/GameInfo';
import RemoteOpponents from '@/components/game-components/opponents/RemoteOpponents';
import HitImpact from '@/components/game-components/player/HitImpact';
import KillCam from '@/components/game-components/player/KillCam';
import { KillFeedRenderer } from '@/components/game-components/toast/KillFeed';
import RotateToLandscape from '@/components/game-components/touch/RotateToLandscape';
import { useIsTouch } from '@/hooks/useIsTouch';
import GameLoading from '@/components/game-components/loading-page/loading-page';
import { getLoopingSound, stopAllSounds } from '@/lib/sound';
import { getGraphicsLevel, getDprForLevel, getGrassCount, getGrassRadius } from '@/lib/graphicsSettings';

interface Player {
  id: string;
  team?: string;
  position?: Vector3;
  velocity?: Vector3;
}

interface ComponentStatus {
  name: string;
  status: 'loading' | 'loaded' | 'failed' | 'unloaded';
  details?: { loadTime?: number; error?: string };
}

const Game: React.FC = () => {
  // Refs
  const obstacles = useRef<Mesh[]>([]);
  const playerDataRef = useRef<{ [playerId: string]: { user: any; position: Vector3; velocity: Vector3; cameraDirection: Vector3 } }>({});
  const playerCenterRef = useRef<Vector3>(new Vector3());
  const cameraDirectionRef = useRef<Vector3>(new Vector3(0, 0, 1));
  const grenadeCoolDownRef = useRef(false);
  const disconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const crosshairRef = useRef<{ triggerHit: (damage?: number) => void } | null>(null);
  const controlsRef = useRef<any>(null);
  const isTouch = useIsTouch();
  const listenerRef = useRef<AudioListener>(new AudioListener());
  const canvasContainerRef = useRef<HTMLDivElement>(null);
  const killFeedRef = useRef<{ id: number; name: string; streak: number }[]>([]);
  const listenersRef = useRef<((list: { id: number; name: string; streak: number }[]) => void)[]>([]);
  const toastIdRef = useRef(0);
  const killStreakRef = useRef(0);
  const vegetationPositionsRef = useRef<Vegetation[] | undefined>(undefined);

  // State
  const [loadedComponents, setLoadedComponents] = useState<Map<string, string>>(new Map());
  const [vegetationPositions, setVegetationPositions] = useState<Vegetation[] | undefined>(undefined);
  const [compounds, setCompounds] = useState<Compound[] | undefined>(undefined);
  const [spawnPoint, setSpawnPoint] = useState<Vector3>();

  // Constants
  const RESOLUTION_SCALE = 1.0;
  const FOV = 105;
  const TOAST_TIMEOUT = 3000;

  const params = useParams<{ tag: string; id: string }>();
  const router = useRouter();
  const handleExit = useCallback(() => router.push('/'), [router]);

  // roomId is just the route — no need to wait for the socket to learn it.
  const roomId = params.id;
  const setRoomId = useRoomStore((s) => s.setRoomId);

  // Defined ahead of useArenaSocket below — the hook fires it directly as
  // onKillCredited when the local player gets a kill.
  const showKillToast = useCallback((name: string) => {
    const id = toastIdRef.current++;
    killStreakRef.current++;
    killFeedRef.current.push({ id, name, streak: killStreakRef.current });
    listenersRef.current.forEach(cb => cb([...killFeedRef.current]));
    setTimeout(() => {
      killFeedRef.current = killFeedRef.current.filter(item => item.id !== id);
      listenersRef.current.forEach(cb => cb([...killFeedRef.current]));
    }, TOAST_TIMEOUT);
  }, []);

  // Owns the server → client socket conversation for the match (see hooks/useArenaSocket.ts).
  const {
    hitTriggerRef,
    pingRef,
    smoothnessRef,
    isPlayerDeadRef: isPlayerDead,
    killerIdRef,
    gameOver,
    remotePlayerIds,
    remotePlayerUsernamesRef,
    remoteSnapshotRef,
    remoteShootEvent,
    remoteDeathEvent,
    remoteHitEvent,
    remoteAbilityEvent,
    remoteHealthEvent,
    setRemoteWalkAudioRef,
    setRemoteShootAudioRef,
  } = useArenaSocket({
    onLocalDeath: () => { killStreakRef.current = 0; },
    playerDataRef,
    crosshairRef,
    onKillCredited: showKillToast,
  });

  // Publish roomId to the store so lib/arenaEmit can read it without it being
  // prop-drilled through the scene.
  useEffect(() => {
    setRoomId(roomId ?? '');
    return () => setRoomId('');
  }, [roomId, setRoomId]);

  // Handlers
  const handleComponentStatusChange = useCallback((componentName: string, status: ComponentStatus['status'], details?: ComponentStatus['details']) => {
    console.log(`Component ${componentName} is ${status}`, details);
    setLoadedComponents(prev => new Map(prev).set(componentName, status));
    if (componentName === 'Ground' && status === 'loaded') {
      console.log('Ground is loaded! Starting minimal scene actions...');
    }
  }, []);

  const handleAllComponentsLoaded = useCallback(() => {
    console.log('All components loaded! Starting full scene actions...');
  }, []);

  const handlePlayerCenterUpdate = useCallback((center: Vector3, cameraDirection: Vector3) => {
    playerCenterRef.current = center.clone();
    cameraDirectionRef.current = cameraDirection.clone();
  }, []);

  const addObstacleRef = useCallback((ref: Mesh | null) => {
    if (ref && !obstacles.current.includes(ref)) {
      obstacles.current.push(ref);
    }
  }, []);

  // Paired with addObstacleRef: without a way to remove a mesh, every
  // tree/rock that ever scrolled into view stayed in the obstacles array
  // forever — see useColliderRefs for the full story on why that happened
  // and why it silently only got worse as a session went on.
  const removeObstacleRef = useCallback((ref: Mesh) => {
    const index = obstacles.current.indexOf(ref);
    if (index !== -1) obstacles.current.splice(index, 1);
  }, []);


  // Effects
  // Touch devices request fullscreen on the first touch instead (TouchControls),
  // since browsers only allow it from a user gesture.
  useEffect(() => {
    // useIsTouch is false on the first render, so also check the media query
    // directly or phones would fire this (gesture-less, always rejected) too.
    if (isTouch || window.matchMedia('(pointer: coarse)').matches) return;
    document.documentElement.requestFullscreen?.().catch(() => {});
  }, [isTouch]);


  useEffect(() => {
    fetch('/api/data')
      .then(res => res.json())
      .then(data => {
        setVegetationPositions(data);
        vegetationPositionsRef.current = data;
      });
  }, []);

  // The hand-placed box compounds, shared with the server. A failed fetch must
  // not block joining the match: the game just runs without them.
  useEffect(() => {
    fetchCompounds()
      .then((list) => {
        storeCompounds(list);
        setCompounds(list);
      })
      .catch((err) => {
        console.warn('Could not load compounds:', err);
        setCompounds([]);
      });
  }, []);

  // Covers leaving the game by any path other than the handleGameOver flow
  // (closing the tab, in-app route change, back button) — stops looping
  // local sounds (walk, breeze) and, critically, disconnects the socket so
  // the server's handleDisconnect fires. The socket is a singleton reused
  // across the app (see lib/socket.ts), so without this a client-side route
  // change (e.g. router.push('/')) leaves it connected — the server never
  // learns the player left, the room never gets torn down, and its bots
  // keep ticking against a "player" who's actually gone. The home page
  // already reconnects on mount if disconnected, so this is safe there.
  //
  // Debounced rather than immediate: React StrictMode (on by default in
  // `next dev`) mounts this effect, fires its cleanup, then mounts again —
  // a synthetic double-invoke to catch missing cleanup, not a real
  // navigation. An immediate disconnect() here fired on that synthetic
  // cleanup and dropped the player moments after joining. Delaying it lets
  // the guaranteed-immediate remount cancel the pending disconnect; a real
  // unmount (no remount coming) lets it fire.
  useEffect(() => {
    if (disconnectTimeoutRef.current) {
      clearTimeout(disconnectTimeoutRef.current);
      disconnectTimeoutRef.current = null;
    }

    return () => {
      stopAllSounds();
      disconnectTimeoutRef.current = setTimeout(() => {
        if (socket.connected) socket.disconnect();
      }, 100);
    };
  }, []);

  // Warns on tab close/refresh while a match is in progress. Browser-native
  // confirm dialog only — its text is ignored by modern browsers, which show
  // their own generic "leave site?" wording; the returnValue assignment is
  // what actually triggers the prompt.
  useEffect(() => {
    if (gameOver) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [gameOver]);

  // Warns on the browser back button too. Next's router navigates this away
  // client-side (no unload), so beforeunload alone never fires for it — we
  // push a guard entry onto history and intercept the resulting popstate.
  // Confirmed: pop the guard for real (skip it, then let the follow-up
  // back happen once, landing one entry before this page). Cancelled:
  // push the guard back so the user stays put.
  useEffect(() => {
    if (gameOver) return;

    window.history.pushState(null, '', window.location.href);

    const handlePopState = () => {
      const confirmed = window.confirm('Leave the match? Your progress in this round will be lost.');
      if (confirmed) {
        window.history.back();
      } else {
        window.history.pushState(null, '', window.location.href);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [gameOver]);

  useEffect(() => {
    const sound = getLoopingSound('breeze');
    sound.volume(1);
    sound.play();
    return () => {
      sound.stop();
    };
  }, []);



  // Memoized Components and Props
  const PlayerWithGroundHeight = useMemo(() => {
    const Component: React.FC<any> = (props) => {
      const getGroundHeight = useGroundHeight();
      return (
        <Player
          {...props}
          spawnPoint={spawnPoint}
          handlePlayerCenterUpdate={handlePlayerCenterUpdate}
          playerDeadRef={isPlayerDead}
          playerCenterRef={playerCenterRef}
          controlsRef={controlsRef}
          grenadeCoolDownRef={grenadeCoolDownRef}
          pingRef={pingRef}
          getGroundHeight={getGroundHeight}
        />
      );
    };
    return React.memo(Component);
  }, [handlePlayerCenterUpdate, roomId]);
  //

  const graphicsLevel = useMemo(() => getGraphicsLevel(), []);
  const dpr = useMemo(() => getDprForLevel(graphicsLevel), [graphicsLevel]);
  // Read once, synchronously: useIsTouch starts false and flips after mount,
  // which would build the desktop grass patch first and then rebuild it.
  const isTouchDevice = useMemo(() => window.matchMedia('(pointer: coarse)').matches, []);
  const grassRadius = getGrassRadius();
  const grassCount = useMemo(() => getGrassCount(graphicsLevel, isTouchDevice), [graphicsLevel, isTouchDevice]);

  const groundProps = useMemo(() => ({
    playerCenterRef,
    addObstacleRef,
    removeObstacleRef,
    vegetationPositions: vegetationPositionsRef.current,
    onComponentStatusChange: handleComponentStatusChange,
    onAllComponentsLoaded: handleAllComponentsLoaded,
    grassCount,
    grassRadius,
  }), [addObstacleRef, removeObstacleRef, handleComponentStatusChange, handleAllComponentsLoaded, vegetationPositions, grassCount, grassRadius]);


  // Calculated Values
  const canvasWidth = Math.floor(window.innerWidth * RESOLUTION_SCALE);
  const canvasHeight = Math.floor(window.innerHeight * RESOLUTION_SCALE);
  const scaleTransform = 1 / RESOLUTION_SCALE;
  const isReady = roomId && Array.isArray(vegetationPositions) && vegetationPositions.length > 0 && compounds !== undefined;
  const isGroundLoaded = loadedComponents.get('Ground') === 'loaded';

  return (
    <div className="w-full h-screen relative flex justify-center items-center" style={{ overflow: 'hidden' }}>
      {isTouch && <RotateToLandscape />}
      {!isGroundLoaded && (
        <div className="fixed inset-0 z-50">
          <GameLoading />
        </div>
      )}
      <KillFeedRenderer subscribe={(cb: (list: { id: number; name: string; streak: number }[]) => void) => listenersRef.current.push(cb)} />
      {isReady ? (
        <>
          {process.env.NODE_ENV !== 'production' && <Stats />}
          <GameInfo
            grenadeCoolDownRef={grenadeCoolDownRef}
            playerCenterRef={playerCenterRef}
            cameraDirectionRef={cameraDirectionRef}
            playerDataRef={playerDataRef}
            crosshairRef={crosshairRef}
            bulletsAvailable={30}
            explosionTimeout={3000}
            kills={0}
            pingRef={pingRef}
            isPlayerDead={isPlayerDead}
            gameOver={gameOver}
            onExit={handleExit}
          />
          <div
            ref={canvasContainerRef}
            style={{ width: '100%', height: '100%', display: 'flex', justifyContent: 'center', alignItems: 'center' }}
          >
            <div style={{ width: `${canvasWidth}px`, height: `${canvasHeight}px`, transform: `scale(${scaleTransform})`, transformOrigin: 'center center' }}>
              <Canvas
                gl={{
                  antialias: false,
                  alpha: true,
                  powerPreference: 'high-performance',
                  preserveDrawingBuffer: false,
                  failIfMajorPerformanceCaveat: false,
                  outputColorSpace: SRGBColorSpace,
                }}
                dpr={dpr}
                frameloop={gameOver ? 'demand' : 'always'} // hold the last frame behind the scores
                style={{ width: `${canvasWidth}px`, height: `${canvasHeight}px`, imageRendering: 'pixelated' }}
                camera={{ position: [0, 0.1, 0], fov: FOV, near: 0.1, far: 1000 }}
              >
                <ambientLight intensity={0.5} />
                <pointLight position={[10, 10, 10]} intensity={1} />
                <Ground {...groundProps}>
                  {/* Unmounted at game over: it re-captures the mouse on any click */}
                  {!gameOver && !isTouch && <PointerLockControls ref={controlsRef} />}
                  <Compounds
                    compounds={compounds ?? []}
                    addObstacleRef={addObstacleRef}
                    removeObstacleRef={removeObstacleRef}
                    playerCenterRef={playerCenterRef}
                  />
                  <PlayerWithGroundHeight
                    obstacles={obstacles.current}
                    otherPlayers={playerDataRef}
                    listenerRef={listenerRef}
                  />
                  <RemoteOpponents
                    smoothnessRef={smoothnessRef}
                    playerDataRef={playerDataRef}
                    listenerRef={listenerRef}
                    playerCenterRef={playerCenterRef}
                    playerIds={remotePlayerIds}
                    playerUsernamesRef={remotePlayerUsernamesRef}
                    snapshotRef={remoteSnapshotRef}
                    shootEvent={remoteShootEvent}
                    deathEvent={remoteDeathEvent}
                    hitEvent={remoteHitEvent}
                    abilityEvent={remoteAbilityEvent}
                    healthEvent={remoteHealthEvent}
                    setAudioRef={setRemoteWalkAudioRef}
                    setShootAudioRef={setRemoteShootAudioRef}
                  />
                  <KillCam
                    isPlayerDead={isPlayerDead}
                    killerIdRef={killerIdRef}
                    playerDataRef={playerDataRef}
                    controlsRef={controlsRef}
                  />
                  <HitImpact playerCenterRef={playerCenterRef} hitTriggerRef={hitTriggerRef} />
                </Ground>
              </Canvas>
            </div>
          </div>
        </>
      ) : (
        <div className="text-white absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">Joining room...</div>
      )}
    </div>
  );
};

export default Game;