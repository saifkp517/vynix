'use client'

// The tutorial: the match's scene and HUD, with lib/tutorial's simulation in
// place of the game server. Nothing here connects to it or saves anything.
import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';

import { useArenaSocket } from '@/hooks/useArenaSocket';
import { useArenaStage } from '@/hooks/useArenaStage';
import { useIsTouch } from '@/hooks/useIsTouch';
import ArenaScene from '@/components/game-components/ArenaScene';
import GameInfo from '@/components/game-components/gameInfo/GameInfo';
import { PotionStatus } from '@/components/game-components/potions/PotionStatus';
import { KillFeedRenderer } from '@/components/game-components/toast/KillFeed';
import { ScorePopups } from '@/components/game-components/toast/ScorePopups';
import RotateToLandscape from '@/components/game-components/touch/RotateToLandscape';
import GameLoading from '@/components/game-components/loading-page/loading-page';
import TutorialWorld from '@/components/tutorial/TutorialWorld';
import { EndScreen, GoalPanel, RoleChoice } from '@/components/tutorial/TutorialPanel';
import { requestGameFullscreen } from '@/lib/fullscreen';
import { buildCover } from '@/lib/tutorial/cover';
import { markTutorialSeen, requestFindMatch } from '@/lib/tutorial/progress';
import { enterTutorial, type TutorialSession } from '@/lib/tutorial/session';

function TutorialGame({ session: { sim, runner } }: { session: TutorialSession }) {
  const stage = useArenaStage();
  const { playerDataRef, playerCenterRef, cameraDirectionRef, crosshairRef, vegetationPositions, isGroundLoaded } = stage;
  const arena = useArenaSocket({
    onLocalDeath: stage.resetKillStreak,
    playerDataRef,
    crosshairRef,
    onKillCredited: stage.showKillToast,
  });
  const isTouch = useIsTouch();
  const router = useRouter();
  const snapshot = useSyncExternalStore(runner.subscribe, runner.getSnapshot, runner.getSnapshot);
  const { phase } = snapshot;
  // A screen with buttons is up: the mouse is theirs and the game ignores input.
  const choosing = phase === 'pick' || phase === 'end';

  useEffect(() => {
    if (vegetationPositions) sim.cover = buildCover(vegetationPositions);
  }, [vegetationPositions, sim]);

  useEffect(() => {
    if (choosing) document.exitPointerLock?.();
  }, [choosing]);

  useEffect(() => {
    if (phase === 'end') markTutorialSeen();
  }, [phase]);

  const exit = useCallback(() => router.push('/'), [router]);
  const skip = useCallback(() => runner.skip(), [runner]);
  const findMatch = useCallback(() => {
    // Fullscreen needs a tap, and this is the last one before the match.
    if (window.matchMedia('(pointer: coarse)').matches) requestGameFullscreen();
    requestFindMatch();
    router.push('/');
  }, [router]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyN' && !e.repeat && !e.ctrlKey && !e.metaKey && !choosing) skip();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [skip, choosing]);

  return (
    <div className="w-full h-screen relative flex justify-center items-center" style={{ overflow: 'hidden' }}>
      {isTouch && <RotateToLandscape />}
      {!isGroundLoaded && (
        <div className="fixed inset-0 z-50">
          <GameLoading />
        </div>
      )}
      <ScorePopups />
      <PotionStatus />
      <KillFeedRenderer subscribe={stage.subscribeKillToasts} />
      {vegetationPositions && (
        <>
          <GameInfo
            playerCenterRef={playerCenterRef}
            cameraDirectionRef={cameraDirectionRef}
            playerDataRef={playerDataRef}
            crosshairRef={crosshairRef}
            explosionTimeout={3000}
            kills={0}
            pingRef={arena.pingRef}
            isPlayerDead={arena.isPlayerDeadRef}
            gameOver={false}
            onExit={exit}
            practice
            inputBlocked={choosing}
          />
          <ArenaScene stage={stage} arena={arena} roomId="tutorial" vegetationPositions={vegetationPositions} captureMouse={!choosing}>
            <TutorialWorld sim={sim} runner={runner} />
          </ArenaScene>
        </>
      )}
      {isGroundLoaded && !choosing && phase !== 'idle' && (
        <GoalPanel snapshot={snapshot} isTouch={isTouch} onSkip={skip} onExit={exit} />
      )}
      {phase === 'pick' && <RoleChoice onChoose={(role) => runner.choose(role)} onExit={exit} />}
      {phase === 'end' && <EndScreen onFindMatch={findMatch} onReplay={() => runner.replay()} onExit={exit} />}
    </div>
  );
}

// The simulation stands in for the server before anything that listens mounts,
// and is taken out however the page is left.
function Tutorial() {
  const [session, setSession] = useState<TutorialSession | null>(null);
  useEffect(() => {
    const entered = enterTutorial();
    setSession(entered);
    return () => entered.leave();
  }, []);

  return session ? <TutorialGame session={session} /> : <GameLoading />;
}

// Browser only, like the match page.
export default dynamic(() => Promise.resolve(Tutorial), { ssr: false });
