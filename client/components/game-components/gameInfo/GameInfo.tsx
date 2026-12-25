// HUD. Inbound state (health, ability, killer name) is pushed
// here by useArenaSocket via useGameInfoStore; outbound emits go through
// lib/arenaEmit.ts. This file no longer touches the socket directly.
import React, { RefObject, useEffect, useState } from 'react';
import { Settings } from 'lucide-react';
import { Vector3 } from 'three';

import { Button, Dialog, IconButton, PingIndicator } from '@/components/ui';
import { SensitivitySlider } from '@/components/settings/SensitivitySlider';
import { useGameInfoStore } from '@/hooks/useGameInfoStore';
import { useIsTouch } from '@/hooks/useIsTouch';
import { usePlayerStore } from '@/hooks/usePlayerStore';
import { useRoomStore } from '@/hooks/useRoomStore';
import { setInputUiBlocked } from '@/lib/input';
import { Crosshair } from '../crosshair/CrossHair';
import { LevelBanner } from '../levels/LevelBanner';
import { PotionStatus } from '../potions/PotionStatus';
import TouchControls from '../touch/TouchControls';
import { DeathStatus } from './DeathStatus';
import { LifeScore } from './LifeScore';
import { PlayerStatus } from './PlayerStatus';
import { RadarUI } from './RadarUI';
import { RoomNotices } from './RoomNotices';
import Scoreboard from './Scoreboard';

interface GameInfoProps {
  crosshairRef: RefObject<any>;
  pingRef: RefObject<number>;
  playerCenterRef: RefObject<Vector3>;
  cameraDirectionRef: RefObject<Vector3>;
  playerDataRef?: RefObject<{ [playerId: string]: { user: any; position: Vector3; velocity: Vector3, cameraDirection: Vector3 } }>;
  /** The Leave button in the settings panel; without it there is none. */
  onExit?: () => void;
  /** The tutorial: no ping, scoreboard or room, which only mean something in a match. */
  practice?: boolean;
  /** Something over the game wants the mouse, like an open settings panel. */
  inputBlocked?: boolean;
}

interface HitEffect {
  id: string;
  rayOrigin: Vector3;
  timestamp: number;
  duration: number;
}

// Presses on the HUD must not reach the window, where usePlayerInput would
// fire a fireball. (The mouse lock only listens to the canvas.)
const keepFromGame = {
  onClick: (e: React.MouseEvent) => e.stopPropagation(),
  onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
};

const LOW_HEALTH_THRESHOLD = 80;

const GameInfo: React.FC<GameInfoProps> = React.memo(
  ({ crosshairRef, pingRef, playerCenterRef, playerDataRef, cameraDirectionRef, onExit, practice = false, inputBlocked = false }) => {
    const roomId = useRoomStore((s) => s.roomId);

    const userid = usePlayerStore((s) => s.playerId);
    const isTouch = useIsTouch();

    // Written by useArenaSocket; nothing here listens to the socket.
    const healthInfo = useGameInfoStore((s) => s.health);
    const dead = useGameInfoStore((s) => s.dead);
    const hitSeq = useGameInfoStore((s) => s.hitSeq);

    // Spawn the screen-flash effect whenever the hook bumps hitSeq. A plain
    // store subscription is enough here (unlike HitImpact) — GameInfo
    // already re-renders on every store change, no per-frame polling needed.
    useEffect(() => {
      if (hitSeq === 0) return;
      const rayOrigin = useGameInfoStore.getState().lastHitRayOrigin;
      if (rayOrigin) createHitEffect(rayOrigin as unknown as Vector3);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hitSeq]);

    const [pingInfo, setPingInfo] = useState(0);
    const [showScoreboard, setShowScoreboard] = useState(false);
    const [showSettings, setShowSettings] = useState(false);
    // On desktop the mouse is pointer-locked; release it so the panel's
    // slider can be used. The next click on the game takes it back.
    const openSettings = () => {
      if (document.pointerLockElement) document.exitPointerLock();
      setShowSettings(true);
    };
    const [hitEffects, setHitEffects] = useState<HitEffect[]>([]);

    // Create hit effect — brief red screen flash/pulse in the direction-agnostic
    // center, distinct from the low-health vignette which is persistent.
    const createHitEffect = (rayOrigin: Vector3) => {
      const newHitEffect: HitEffect = {
        id: Date.now().toString() + Math.random(),
        rayOrigin,
        timestamp: Date.now(),
        duration: 1000,
      };

      setHitEffects(prev => [...prev, newHitEffect]);

      setTimeout(() => {
        setHitEffects(prev => prev.filter(effect => effect.id !== newHitEffect.id));
      }, newHitEffect.duration);
    };

    useEffect(() => {
      const interval = setInterval(() => {
        setPingInfo(pingRef.current || 0);
      }, 1000);

      return () => clearInterval(interval);
    }, []);

    // Gameplay input is off while settings are open (lib/input also drops it while the player is dead).
    useEffect(() => {
      // The scoreboard is an overlay you glance at, so it doesn't stop movement.
      setInputUiBlocked(showSettings || inputBlocked);
      return () => setInputUiBlocked(false);
    }, [showSettings, inputBlocked]);

    useEffect(() => {
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          if (showSettings) {
            setShowSettings(false);
          } else if (showScoreboard) {
            setShowScoreboard(false);
          }
        }
        // In the settings Tab moves between the controls.
        else if (event.key === 'Tab' && !showSettings) {
          // Hold to show; the keyup listener below hides it again.
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) setShowScoreboard(true);
        }
        else if (event.key.toLowerCase() === 'p') {
          event.preventDefault();
          event.stopPropagation();
          openSettings();
        }
      };

      const handleKeyUp = (event: KeyboardEvent) => {
        if (event.key === 'Tab' && !showSettings) {
          event.preventDefault();
          setShowScoreboard(false);
        }
      };

      document.addEventListener('keydown', handleKeyDown, { capture: true });
      document.addEventListener('keyup', handleKeyUp, { capture: true });

      return () => {
        document.removeEventListener('keydown', handleKeyDown, { capture: true });
        document.removeEventListener('keyup', handleKeyUp, { capture: true });
      };
    }, [showScoreboard, showSettings]);

    // Low-health vignette — a persistent (not fading) red glow around the
    // screen edges standing in for "bloody vision" the lower your health
    // gets. Center stays clear (that's where you're actually aiming), so
    // the gradient is inverted from the old hit-flash: transparent middle,
    // red edges. Opacity ramps linearly from 0 at LOW_HEALTH_THRESHOLD down
    // to fully opaque at 0hp, instead of snapping on/off.
    const lowHealthOpacity = Math.max(
      0,
      Math.min(1, (LOW_HEALTH_THRESHOLD - healthInfo) / LOW_HEALTH_THRESHOLD),
    );

    return (
      <>
        {lowHealthOpacity > 0 && (
          <div
            className="fixed inset-0 pointer-events-none z-45 transition-opacity duration-300"
            style={{
              background: `radial-gradient(ellipse at center, transparent 40%, rgba(255, 0, 0, 0.85) 100%)`,
              opacity: lowHealthOpacity,
            }}
          />
        )}

        {/* Hit Effects Overlay */}
        {hitEffects.map(({ id }) => (
          <React.Fragment key={id}>
            <div
              className="pointer-events-none fixed inset-0 z-45 animate-out fade-out-0 fill-mode-forwards duration-300"
              style={{ background: 'radial-gradient(circle at center, rgba(255, 0, 0, 0.3) 0%, rgba(255, 0, 0, 0.1) 50%, transparent 100%)' }}
            />
            <div
              className="pointer-events-none fixed inset-0 z-44 animate-out fade-out-0 fill-mode-forwards duration-500"
              style={{ background: 'radial-gradient(ellipse at center, transparent 60%, rgba(255, 0, 0, 0.2) 100%)' }}
            />
          </React.Fragment>
        ))}

        {/* Scoreboard Component */}
        {!practice && (
          <Scoreboard
            currentUserId={userid}
            isVisible={showScoreboard}
            onToggle={() => setShowScoreboard(!showScoreboard)}
            onClose={() => setShowScoreboard(false)}
          />
        )}

        <RoomNotices />

        {/* Top centre, one under the other so that none covers another.
            Narrow on touch screens, where the kill feed is beside it. */}
        <div className={`pointer-events-none fixed top-[max(0.5rem,env(safe-area-inset-top))] left-1/2 z-40 flex w-max -translate-x-1/2 flex-col items-center gap-2 ${isTouch ? 'max-w-[12.5rem]' : 'max-w-[min(28rem,70vw)]'}`}>
          {!practice && <LifeScore playerId={userid} />}
          <DeathStatus />
          <LevelBanner />
          <PotionStatus />
        </div>

        {/* Top right: ping and settings (P on desktop). */}
        <div
          className="fixed top-[calc(env(safe-area-inset-top)+0.5rem)] right-[calc(env(safe-area-inset-right)+0.5rem)] z-40 flex items-center gap-3"
          {...keepFromGame}
        >
          {!practice && <PingIndicator ms={pingInfo} />}
          <IconButton label={isTouch ? 'Settings' : 'Settings (P)'} icon={Settings} onClick={openSettings} />
        </div>

        {playerDataRef && (
          <RadarUI
            myPlayerId={userid!}
            myPositionRef={playerCenterRef}
            playerDataRef={playerDataRef}
            cameraDirectionRef={cameraDirectionRef}
          />
        )}

        <PlayerStatus />

        {/* Hit markers and recharge ring */}
        {!dead && !inputBlocked && <Crosshair ref={crosshairRef} />}

        {isTouch && <TouchControls />}

        <div {...keepFromGame}>
          <Dialog
            open={showSettings}
            onClose={() => setShowSettings(false)}
            title="Settings"
            actions={onExit && <Button variant="secondary" onClick={onExit}>Leave arena</Button>}
          >
            {isTouch
              ? <SensitivitySlider kind="touch" label="Touch look sensitivity" />
              : <SensitivitySlider kind="mouse" label="Mouse look sensitivity" />}
            {onExit && <p className="mt-4 text-xs text-moon-mute">Leaving ends this run. Its score is saved.</p>}
          </Dialog>
        </div>

        {!practice && !isTouch && (
          <p className="pointer-events-none fixed bottom-2 left-3 z-30 font-sans text-xs text-moon-haze tabular-nums moon-shadow">
            Room {roomId || '–'}
          </p>
        )}
      </>
    );
  }
);

export default GameInfo;
