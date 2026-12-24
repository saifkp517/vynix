// HUD. Inbound state (health, ability, killer name) is pushed
// here by useArenaSocket via useGameInfoStore; outbound emits go through
// lib/arenaEmit.ts. This file no longer touches the socket directly.
import React, { RefObject, useEffect, useRef, useState } from 'react';
import { Footprints, Heart, Shield, Settings, X, Droplet } from 'lucide-react';
import { Vector3 } from 'three';

import { setInputUiBlocked } from '@/lib/input';
import { RadarUI } from './RadarUI';
import Scoreboard from './Scoreboard';
import { RoomNotices } from './RoomNotices';
import { LifeScore } from './LifeScore';
import { CastCooldownRing } from '../hud/CastCooldownRing';
import TouchControls from '../touch/TouchControls';
import { Crosshair } from '../crosshair/CrossHair';
import { SensitivitySlider } from '@/components/settings/SensitivitySlider';

import { LevelBanner } from '../levels/LevelBanner';
import { useGameInfoStore } from '@/hooks/useGameInfoStore';
import { HealthPips } from '../HealthPips';
import { healthBar } from '../../../../shared/healthBar';
import { useCanAfford, useManaStore } from '@/lib/mana';
import { slamCooldownRemaining } from '@/lib/stomps';
import { STOMP_MANA_COST } from '../../../../shared/stomp';
import { useNoManaPulse } from '@/hooks/useNoManaPulse';
import { MANA_COLOR, MANA_MAX } from '../../../../shared/mana';
import { useRoomStore } from '@/hooks/useRoomStore';
import { usePlayerStore } from '@/hooks/usePlayerStore';
import { useIsTouch } from '@/hooks/useIsTouch';

interface Player {
  playerId: string;
  room: string;
  username: string;
  position: Vector3;
  velocity: Vector3;
  health: number;
  isDead: boolean;
  kills: number;
  deaths: number;
  cameraDirection: Vector3
}

interface GameInfoProps {
  crosshairRef: RefObject<any>;
  explosionTimeout: number | null;
  kills: number;
  pingRef: RefObject<number>;
  playerCenterRef: RefObject<Vector3>;
  cameraDirectionRef: RefObject<Vector3>;
  playerDataRef?: RefObject<{ [playerId: string]: { user: any; position: Vector3; velocity: Vector3, cameraDirection: Vector3 } }>;
  isPlayerDead?: RefObject<boolean>;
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

const LOW_HEALTH_THRESHOLD = 80;
// Pips only show above 100 health, where the bar is always this colour (emerald-400).
const HEALTH_PIP_COLOR = '#34d399';

const GameInfo: React.FC<GameInfoProps> = React.memo(
  ({ crosshairRef, kills, pingRef, isPlayerDead, playerCenterRef, playerDataRef, cameraDirectionRef, onExit, practice = false, inputBlocked = false }) => {
    const roomId = useRoomStore((s) => s.roomId);

    const userid = usePlayerStore((s) => s.playerId);
    const isTouch = useIsTouch();

    // Server-pushed HUD state — useArenaSocket writes these into
    // useGameInfoStore on 'hit' / 'healthRegen' / 'playerRespawned' /
    // 'playerDead'. Nothing here
    // calls socket.on any more.
    const healthInfo = useGameInfoStore((s) => s.health);
    const killerName = useGameInfoStore((s) => s.killerName);
    const lastLife = useGameInfoStore((s) => s.lastLife);
    const shieldUp = useGameInfoStore((s) => s.shieldUp);
    const mana = useManaStore((s) => s.mana);
    const canSlam = useCanAfford(STOMP_MANA_COST);
    const manaRowRef = useRef<HTMLDivElement>(null);
    useNoManaPulse(manaRowRef, 'shake');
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
    // slider can be used. Clicking outside the panel to close it re-locks.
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
        else if (event.key === 'Tab') {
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
        if (event.key === 'Tab') {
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

    const getPingColor = (ping: number) => {
      if (ping < 50) return 'text-emerald-400';
      if (ping < 100) return 'text-yellow-400';
      return 'text-red-400';
    };

    const getPingBars = (ping: number) => {
      const bars = [];
      const levels = [25, 50, 75, 100];

      for (let i = 0; i < 4; i++) {
        const isActive = ping > levels[i];
        const height = `h-${i + 2}`;
        const color = ping < 50 ? 'bg-emerald-400' : ping < 100 ? 'bg-yellow-400' : 'bg-red-400';

        bars.push(
          <div
            key={i}
            className={`w-0.5 ${height} rounded-full transition-colors ${isActive ? color : 'bg-gray-600'}`}
          />
        );
      }
      return bars;
    };

    const getHealthColor = (health: number) => {
      if (health > 60) return 'text-emerald-400';
      if (health > 30) return 'text-yellow-400';
      return 'text-red-400';
    };

    // The colours and the vignette follow the total, so a player with a stack never reads as low.
    const bar = healthBar(healthInfo);

    const getHealthBarColor = (health: number) => {
      if (health > 60) return 'bg-emerald-400';
      if (health > 30) return 'bg-yellow-400';
      return 'bg-red-400';
    };

    // Hit Animation Component — brief flash + pulse on taking damage
    const HitAnimation = ({ effect }: { effect: HitEffect }) => {
      const elapsed = Date.now() - effect.timestamp;
      const flashOpacity = Math.max(0, 1 - (elapsed / 300));
      const pulseIntensity = Math.max(0, 1 - (elapsed / 500));

      return (
        <>
          {flashOpacity > 0 && (
            <div
              className="fixed inset-0 pointer-events-none z-45"
              style={{
                background: `radial-gradient(circle at center, rgba(255, 0, 0, ${flashOpacity * 0.3}) 0%, rgba(255, 0, 0, ${flashOpacity * 0.1}) 50%, transparent 100%)`,
              }}
            />
          )}

          {pulseIntensity > 0 && (
            <div
              className="fixed inset-0 pointer-events-none z-44"
              style={{
                background: `radial-gradient(ellipse at center, transparent 60%, rgba(255, 0, 0, ${pulseIntensity * 0.2}) 100%)`,
              }}
            />
          )}
        </>
      );
    };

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
        {hitEffects.map(effect => (
          <HitAnimation key={effect.id} effect={effect} />
        ))}

        {/* Scoreboard Component */}
        {!practice && (
          <Scoreboard
            roomId={roomId}
            currentUserId={userid}
            isVisible={showScoreboard}
            onToggle={() => setShowScoreboard(!showScoreboard)}
            onClose={() => setShowScoreboard(false)}
          />
        )}

        <LevelBanner />
        <RoomNotices />

        {!practice && <LifeScore playerId={userid} />}

        {/* Network Status - Top Right */}
        <div className="fixed top-2 right-2 z-30">
          {playerDataRef && (
            <RadarUI
              myPlayerId={userid!}
              myPositionRef={playerCenterRef}
              playerDataRef={playerDataRef}
              cameraDirectionRef={cameraDirectionRef}
            />
          )}
          {!practice && (
            <div className="flex items-center space-x-2 bg-black/50 rounded-full px-3 py-1">
              <div className="flex items-end space-x-0.5">
                {getPingBars(pingInfo)}
              </div>
              <span className={`text-xs font-medium tabular-nums ${getPingColor(pingInfo)}`}>
                {pingInfo}
              </span>
            </div>
          )}
        </div>

        {/* Bottom Center Bar - Health, Mana, Slam, Shield */}
        <div className="fixed bottom-4 left-1/2 transform -translate-x-1/2 z-30">
          <div className="flex items-center space-x-3 bg-black/50 rounded-3xl px-4 py-1.5">
            <div className="flex flex-col gap-1 text-white/90">
              {/* A row of its own above the bar (the pill grows upward from the bottom, so the rows below stay put).
                  Left margin = heart 14 + number w-9 (36) + two gaps (6 each): it lines up with the bar. */}
              {bar.pips > 0 && (
                <div className="ml-[62px]">
                  <HealthPips pips={bar.pips} color={HEALTH_PIP_COLOR} size={6} />
                </div>
              )}
              <div className="flex items-center space-x-1.5">
                <Heart size={14} className={getHealthColor(healthInfo)} />
                <span className="text-sm font-bold tabular-nums w-9 text-right">{healthInfo}</span>
                <div className="w-24 sm:w-40 h-2 bg-white/10 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${getHealthBarColor(healthInfo)}`}
                    style={{ width: `${bar.fill * 100}%` }}
                  />
                </div>
              </div>
              {/* Mana: fireballs and slams spend it, blocked hits earn some. */}
              <div ref={manaRowRef} className="flex items-center space-x-1.5">
                <Droplet size={14} style={{ color: MANA_COLOR }} />
                <span className="text-sm font-bold tabular-nums w-9 text-right">{Math.floor(mana)}</span>
                <div className="w-24 sm:w-40 h-2 bg-white/10 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.max(0, Math.min(100, (mana / MANA_MAX) * 100))}%`,
                      backgroundColor: MANA_COLOR,
                    }}
                  />
                </div>
              </div>
            </div>

            <div className="w-px h-4 bg-white/15" />

            {/* Slam: a ring drains while it recharges. Touch screens show it on the button. */}
            {!isTouch && (
              <>
                <div className={`flex items-center space-x-1.5 ${canSlam && !shieldUp ? 'text-white/80' : 'text-white/35'}`}>
                  <span className="relative flex h-6 w-6 items-center justify-center">
                    <Footprints size={14} />
                    <CastCooldownRing remaining={slamCooldownRemaining} size={26} stroke={2.5} style={{ position: 'absolute', left: -1, top: -1 }} />
                  </span>
                  <span className="text-xs">E</span>
                </div>
                <div className="w-px h-4 bg-white/15" />
              </>
            )}

            <div className="flex items-center space-x-1.5">
              <Shield size={14} className={shieldUp ? 'text-sky-300' : 'text-white/40'} />
              <span className={`text-xs ${shieldUp ? 'font-bold text-sky-300' : 'text-white/50'}`}>
                {shieldUp ? 'SHIELD UP' : isTouch ? 'hold shield' : 'hold right mouse'}
              </span>
            </div>
          </div>
        </div>

        {/* Death Screen — a corner toast, not a full-screen block, so the
            killcam (spectating whoever killed you) stays visible behind it */}
        {isPlayerDead?.current && (
          <div className="fixed top-6 left-1/2 -translate-x-1/2 z-50 pointer-events-none">
            <div className="bg-black/60 rounded-lg px-5 py-2.5 border border-red-500/30 flex items-center gap-2.5">
              <div className="w-3.5 h-3.5 border-2 border-red-400/30 border-t-red-500 rounded-full animate-spin" />
              <h1 className="text-white text-sm font-light tracking-wide">
                Eliminated{killerName ? <span className="text-white/60"> by {killerName}</span> : null}
              </h1>
              {lastLife && (
                <p className="text-sm tabular-nums text-white/60">
                  This life <span className="font-semibold text-white">{lastLife.score}</span>
                  {' · '}
                  {lastLife.record
                    ? <span className="font-semibold text-amber-300">new all-time best!</span>
                    : lastLife.score > 0 && lastLife.score >= lastLife.best
                    ? <span className="font-semibold text-amber-300">your best</span>
                    : <>best <span className="font-semibold text-white">{lastLife.best}</span></>}
                </p>
              )}
            </div>
            {lastLife?.wouldPlace && (
              <p className="mx-auto mt-1.5 w-fit rounded-lg bg-black/60 px-4 py-1.5 text-center text-xs text-white/80">
                Good for place <span className="font-semibold text-amber-300">{lastLife.wouldPlace}</span> on today’s leaderboard. Log in to appear on it.
              </p>
            )}
          </div>
        )}

        {/* Hit markers and recharge ring */}
        {!isPlayerDead?.current && !inputBlocked && <Crosshair ref={crosshairRef} />}

        {isTouch && <TouchControls />}

        {/* Settings: gear at top centre on every device (P on desktop). */}
        <div
          className="fixed z-40"
          style={isTouch
            ? { top: 'calc(env(safe-area-inset-top) + 0.5rem)', left: '50%', transform: 'translate(-50%, 2.25rem)' }
            : { top: '3.25rem', left: '50%', transform: 'translateX(-50%)' }}
        >
          <button
            type="button"
            aria-label="Settings"
            title={isTouch ? 'Settings' : 'Settings (P)'}
            className="w-10 h-10 rounded-full bg-black/40 border border-white/20 flex items-center justify-center text-white/80 hover:bg-white/20 active:bg-white/20"
            // Stop the click reaching the document, where PointerLockControls
            // would immediately re-lock the mouse.
            onClick={(e) => { e.stopPropagation(); openSettings(); }}
          >
            <Settings size={18} />
          </button>
        </div>
            {showSettings && (
              <div
                className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3"
                onClick={() => setShowSettings(false)}
              >
                <div
                  role="dialog"
                  aria-label="Settings"
                  className="w-full max-w-sm max-h-[calc(100svh-1.5rem)] overflow-y-auto rounded-2xl border border-white/10 bg-neutral-900/95"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between px-6 pt-4">
                    <span className="text-[11px] uppercase tracking-[0.2em] text-white font-medium">Settings</span>
                    <button
                      type="button"
                      aria-label="Close settings"
                      className="p-2 rounded-full active:bg-white/10"
                      onClick={() => setShowSettings(false)}
                    >
                      <X size={18} className="text-neutral-300" />
                    </button>
                  </div>
                  {isTouch
                    ? <SensitivitySlider kind="touch" label="Touch look sensitivity" />
                    : <SensitivitySlider kind="mouse" label="Mouse look sensitivity" />}
                  {onExit && (
                    <div className="px-6 pb-5">
                      <button
                        type="button"
                        className="min-h-11 w-full rounded-lg border border-red-400/40 text-sm font-medium text-red-200 hover:bg-red-500/15 active:bg-red-500/15"
                        onClick={onExit}
                      >
                        Leave arena
                      </button>
                      <p className="mt-2 text-center text-xs text-neutral-400">This run ends here. Its score is saved.</p>
                    </div>
                  )}
                </div>
              </div>
            )}

        {/* Room Info - Subtle Bottom Left */}
        {!practice && (
          <div className="fixed bottom-2 left-2 z-30">
            <div className="text-xs text-white/40 space-y-0.5">
              <div>Room: {roomId || 'N/A'}</div>
              <div>ID: {userid || 'N/A'}</div>
            </div>
          </div>
        )}
      </>
    );
  }
);

export default GameInfo;