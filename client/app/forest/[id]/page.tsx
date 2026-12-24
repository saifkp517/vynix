'use client'

import React, { useRef, useEffect, useCallback } from 'react';
import { Stats } from '@react-three/drei';
import dynamic from 'next/dynamic';
import { useParams, useRouter } from 'next/navigation';

import socket from '@/lib/socket';
import { useRoomStore } from '@/hooks/useRoomStore';
import { useArenaSocket } from '@/hooks/useArenaSocket';
import { useArenaStage } from '@/hooks/useArenaStage';
import { useMatchLost } from '@/hooks/useMatchLost';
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
  const disconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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

  // Not in this match any more (refresh, old link, dropped connection). The
  // final scores win if the match simply finished.
  const matchLost = useMatchLost(roomId);
  const showLost = !!matchLost && !gameOver;
  const matchOver = gameOver || showLost;
  const handleLostExit = useCallback(() => router.replace('/'), [router]);

  // Publish roomId to the store so lib/arenaEmit can read it without it being
  // prop-drilled through the scene.
  useEffect(() => {
    setRoomId(roomId ?? '');
    return () => setRoomId('');
  }, [roomId, setRoomId]);

  // Effects
  // Covers leaving the game by any path other than the handleGameOver flow
  // (closing the tab, in-app route change, back button) — stops looping
  // local sounds (walk, ambience) and, critically, disconnects the socket so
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
      // Only this connection: the lobby may have opened a new one by then.
      const leavingId = socket.id;
      disconnectTimeoutRef.current = setTimeout(() => {
        if (socket.connected && socket.id === leavingId) socket.disconnect();
      }, 100);
    };
  }, []);

  // Warns on tab close/refresh while a match is in progress. Browser-native
  // confirm dialog only — its text is ignored by modern browsers, which show
  // their own generic "leave site?" wording; the returnValue assignment is
  // what actually triggers the prompt.
  useEffect(() => {
    if (matchOver) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [matchOver]);

  // Warns on the browser back button too. Next's router navigates this away
  // client-side (no unload), so beforeunload alone never fires for it — we
  // push a guard entry onto history and intercept the resulting popstate.
  // Confirmed: pop the guard for real (skip it, then let the follow-up
  // back happen once, landing one entry before this page). Cancelled:
  // push the guard back so the user stays put.
  useEffect(() => {
    if (matchOver) return;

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
  }, [matchOver]);

  const isReady = roomId && Array.isArray(vegetationPositions) && vegetationPositions.length > 0;

  if (showLost) return <MatchLostScreen lost={matchLost} onExit={handleLostExit} />;

  return (
    <div className="w-full h-screen relative flex justify-center items-center" style={{ overflow: 'hidden' }}>
      {isTouch && <RotateToLandscape />}
      {!isGroundLoaded && (
        <div className="fixed inset-0 z-50">
          <GameLoading />
        </div>
      )}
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
            captureMouse={!gameOver} // the exit button needs the mouse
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
