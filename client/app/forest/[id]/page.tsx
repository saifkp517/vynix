'use client'

import React, { useEffect, useCallback } from 'react';
import { Stats } from '@react-three/drei';
import dynamic from 'next/dynamic';
import { useParams, useRouter } from 'next/navigation';

import { cancelLeave, findAnotherArena, leaveRun, leaveRunSoon } from '@/lib/run';
import { useRoomStore } from '@/hooks/useRoomStore';
import { useArenaSocket } from '@/hooks/useArenaSocket';
import { useArenaStage } from '@/hooks/useArenaStage';
import { useMatchLost } from '@/hooks/useMatchLost';
import { Reconnecting } from '@/components/game-components/gameInfo/Reconnecting';
import MatchLostScreen from '@/components/game-components/gameInfo/MatchLostScreen';

import ArenaScene from '@/components/game-components/ArenaScene';
import GameInfo from '@/components/game-components/gameInfo/GameInfo';
import { PotionStatus } from '@/components/game-components/potions/PotionStatus';
import { KillFeedRenderer } from '@/components/game-components/toast/KillFeed';
import { ScorePopups } from '@/components/game-components/toast/ScorePopups';
import RotateToLandscape from '@/components/game-components/touch/RotateToLandscape';
import GameLoading from '@/components/game-components/loading-page/loading-page';
import { stopAllSounds } from '@/lib/sound';

const Game: React.FC = () => {
  // Refs shared with the scene, forest data, loading state, kill toasts.
  const stage = useArenaStage();
  const { playerDataRef, playerCenterRef, cameraDirectionRef, crosshairRef, isTouch, vegetationPositions, isGroundLoaded } = stage;

  const params = useParams<{ tag: string; id: string }>();
  const router = useRouter();
  const handleExit = useCallback(() => router.push('/'), [router]);

  // roomId is just the route — no need to wait for the socket to learn it.
  const roomId = params.id;
  const setRoomId = useRoomStore((s) => s.setRoomId);

  // Owns the server → client socket conversation for the match (see hooks/useArenaSocket.ts).
  const arena = useArenaSocket({
    onLocalDeath: stage.resetKillStreak,
    playerDataRef,
    crosshairRef,
    onKillCredited: stage.showKillToast,
  });
  const { pingRef, isPlayerDeadRef: isPlayerDead, gameOver } = arena;

  // Gets us in, and back in. The final scores win if the match simply finished.
  const { entered, reconnecting, lost: matchLost, findAnother } = useMatchLost(roomId);
  const showLost = !!matchLost && !gameOver;
  const matchOver = gameOver || showLost;
  const handleLostExit = useCallback(() => {
    if (findAnother) findAnotherArena();
    router.replace('/');
  }, [router, findAnother]);

  // Publish roomId to the store so lib/arenaEmit can read it without it being
  // prop-drilled through the scene.
  useEffect(() => {
    setRoomId(roomId ?? '');
    return () => setRoomId('');
  }, [roomId, setRoomId]);

  // Leaving by any in-app way (the exit button, the back button) is pressing
  // Leave, and says so to the server. Closing or refreshing the tab runs none
  // of this: the run waits a minute for the player to return.
  useEffect(() => {
    cancelLeave();
    return () => {
      stopAllSounds();
      leaveRunSoon();
    };
  }, []);

  // Warns on the browser back button, the one accidental way out that can't be
  // undone. Next's router navigates this away client-side, so we push a guard
  // entry onto history and intercept the resulting popstate.
  // Confirmed: pop the guard for real (skip it, then let the follow-up
  // back happen once, landing one entry before this page). Cancelled:
  // push the guard back so the user stays put.
  useEffect(() => {
    if (matchOver) return;

    window.history.pushState(null, '', window.location.href);

    const handlePopState = () => {
      const confirmed = window.confirm('Leave the arena? This run ends here.');
      if (confirmed) {
        leaveRun(); // now: the page behind may be another site, which runs no cleanup here
        window.history.back();
      } else {
        window.history.pushState(null, '', window.location.href);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [matchOver]);

  const isReady = roomId && Array.isArray(vegetationPositions) && vegetationPositions.length > 0;

  if (showLost) return <MatchLostScreen lost={matchLost} onExit={handleLostExit} />;

  return (
    <div className="w-full h-screen relative flex justify-center items-center" style={{ overflow: 'hidden' }}>
      {isTouch && <RotateToLandscape />}
      {!(isGroundLoaded && (entered || gameOver)) && (
        <div className="fixed inset-0 z-50">
          <GameLoading />
        </div>
      )}
      {reconnecting && entered && !gameOver && <Reconnecting onLeave={handleExit} />}
      <ScorePopups />
      {!gameOver && <PotionStatus />}
      <KillFeedRenderer subscribe={stage.subscribeKillToasts} />
      {isReady ? (
        <>
          {process.env.NODE_ENV !== 'production' && <Stats />}
          <GameInfo
              playerCenterRef={playerCenterRef}
            cameraDirectionRef={cameraDirectionRef}
            playerDataRef={playerDataRef}
            crosshairRef={crosshairRef}
            explosionTimeout={3000}
            kills={0}
            pingRef={pingRef}
            isPlayerDead={isPlayerDead}
            gameOver={gameOver}
            onExit={handleExit}
          />
          <ArenaScene
            stage={stage}
            arena={arena}
            roomId={roomId}
            vegetationPositions={vegetationPositions}
            captureMouse={!gameOver && !reconnecting} // their buttons need the mouse
            paused={gameOver} // hold the last frame behind the scores
          />
        </>
      ) : (
        <div className="text-white absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">Joining room...</div>
      )}
    </div>
  );
};

// Browser only: audio and canvas setup need `window`, so rendering this on the
// server (which a refresh does) failed with a 500.
export default dynamic(() => Promise.resolve(Game), { ssr: false });
