// HUD + chat. Inbound state (health, ability, killer name, chat) is pushed
// here by useArenaSocket via useGameInfoStore; outbound emits go through
// lib/arenaEmit.ts. This file no longer touches the socket directly.
import React, { RefObject, useEffect, useState, useRef } from 'react';
import { Heart, MessageCircle, Shield, Users, Settings, X, Droplet } from 'lucide-react';
import { Vector3 } from 'three';

import { emitSendMessage } from '@/lib/arenaEmit';
import { setInputUiBlocked } from '@/lib/input';
import { RadarUI } from './RadarUI';
import Scoreboard from './Scoreboard';
import { GameOverSequence, MatchTimer } from './GameOverSequence';
import TouchControls from '../touch/TouchControls';
import { Crosshair } from '../crosshair/CrossHair';
import { SensitivitySlider } from '@/components/settings/SensitivitySlider';

import { LevelBanner } from '../levels/LevelBanner';
import { TrapHud } from '../traps/TrapHud';
import { KingHud } from '../status/KingHud';
import { useGameInfoStore } from '@/hooks/useGameInfoStore';
import { useManaStore } from '@/lib/mana';
import { MANA_COLOR, MANA_MAX } from '../../../../shared/mana';
import { useRoomStore } from '@/hooks/useRoomStore';
import { usePlayerStore } from '@/hooks/usePlayerStore';
import { useIsTouch } from '@/hooks/useIsTouch';

interface Player {
  socketId: string;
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
  gameOver: boolean;
  onExit: () => void;
}

interface HitEffect {
  id: string;
  rayOrigin: Vector3;
  timestamp: number;
  duration: number;
}

const LOW_HEALTH_THRESHOLD = 80;

const GameInfo: React.FC<GameInfoProps> = React.memo(
  ({ crosshairRef, kills, pingRef, isPlayerDead, playerCenterRef, playerDataRef, cameraDirectionRef, gameOver, onExit }) => {
    const roomId = useRoomStore((s) => s.roomId);

    const userid = usePlayerStore((s) => s.socketId);
    const isTouch = useIsTouch();

    // Server-pushed HUD state — useArenaSocket writes these into
    // useGameInfoStore on 'hit' / 'healthRegen' / 'playerRespawned' /
    // 'playerDead' / 'receiveMessage'. Nothing here
    // calls socket.on any more.
    const healthInfo = useGameInfoStore((s) => s.health);
    const killerName = useGameInfoStore((s) => s.killerName);
    const shieldUp = useGameInfoStore((s) => s.shieldUp);
    const mana = useManaStore((s) => s.mana);
    const chatMessages = useGameInfoStore((s) => s.chatMessages);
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
    const [showChat, setShowChat] = useState(false);
    const [showSettings, setShowSettings] = useState(false);
    // On desktop the mouse is pointer-locked; release it so the panel's
    // slider can be used. Clicking outside the panel to close it re-locks.
    const openSettings = () => {
      if (document.pointerLockElement) document.exitPointerLock();
      setShowSettings(true);
    };
    const [chatMessage, setChatMessage] = useState('');
    const chatInputRef = useRef<HTMLInputElement>(null);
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

    const [now, setNow] = useState(Date.now());
    // Server sends startTime/duration once on 'gameStarted', caught by
    // useMatchmaking on the lobby page (before this component mounts) and
    // stashed in useRoomStore; remaining time is computed locally every
    // tick instead of the server pushing a countdown.
    const matchTiming = useRoomStore((state) => state.matchTiming);

    useEffect(() => {
      const interval = setInterval(() => setNow(Date.now()), 250);
      return () => clearInterval(interval);
    }, []);

    const matchTimeRemainingMs = matchTiming
      ? Math.max(0, matchTiming.startTime + matchTiming.duration - now)
      : null;

    useEffect(() => {
      const interval = setInterval(() => {
        setPingInfo(pingRef.current || 0);
      }, 1000);

      return () => clearInterval(interval);
    }, []);

    // Gameplay input is off while chat or the scoreboard is open and once the
    // match is over (lib/input also drops it while the player is dead).
    useEffect(() => {
      // The scoreboard is an overlay you glance at, so it doesn't stop movement.
      setInputUiBlocked(showChat || showSettings || gameOver);
      return () => setInputUiBlocked(false);
    }, [showChat, showSettings, gameOver]);

    const handleSendMessage = () => {
      if (chatMessage.trim()) {
        emitSendMessage(userid, chatMessage.trim());
        setChatMessage('');
        setShowChat(false);
      }
    };

    useEffect(() => {
      if (gameOver) return; // Tab has to reach the exit button
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key.toLowerCase() === 'c' && !showChat) {
          event.preventDefault();
          event.stopPropagation();
          setShowChat(true);
          setChatMessage('');
          setTimeout(() => {
            chatInputRef.current?.focus();
          }, 100);
        }
        else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          if (showSettings) {
            setShowSettings(false);
          } else if (showChat) {
            setShowChat(false);
            setChatMessage('');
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
        else if (event.key.toLowerCase() === 'p' && !showChat) {
          event.preventDefault();
          event.stopPropagation();
          openSettings();
        }
        else if (event.key === 'Enter' && showChat) {
          event.preventDefault();
          event.stopPropagation();
          handleSendMessage();
          return;
        }

        if (showChat) {
          event.stopPropagation();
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
    }, [showChat, showScoreboard, showSettings, chatMessage, handleSendMessage, gameOver]);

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

    const getRecentMessages = () => {
      return chatMessages.slice(-2);
    };

    const getHealthColor = (health: number) => {
      if (health > 60) return 'text-emerald-400';
      if (health > 30) return 'text-yellow-400';
      return 'text-red-400';
    };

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

    if (gameOver) return <GameOverSequence currentUserId={userid} onExit={onExit} />;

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
        <Scoreboard
          roomId={roomId}
          currentUserId={userid}
          isVisible={showScoreboard}
          onToggle={() => setShowScoreboard(!showScoreboard)}
          onClose={() => setShowScoreboard(false)}
        />

        <LevelBanner />
        <TrapHud />
        {playerDataRef && (
          <KingHud playerCenterRef={playerCenterRef} cameraDirectionRef={cameraDirectionRef} playerDataRef={playerDataRef} />
        )}

        {/* Match Timer - Top Center */}
        {matchTimeRemainingMs !== null && <MatchTimer remainingMs={matchTimeRemainingMs} />}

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
          <div className="flex items-center space-x-2 bg-black/50 rounded-full px-3 py-1">
            <div className="flex items-end space-x-0.5">
              {getPingBars(pingInfo)}
            </div>
            <span className={`text-xs font-medium tabular-nums ${getPingColor(pingInfo)}`}>
              {pingInfo}
            </span>
          </div>
        </div>

        {/* Persistent Chat Log - Bottom Left */}
        {!showChat && getRecentMessages().length > 0 && (
          <div className="fixed bottom-20 left-4 z-20 pointer-events-none">
            <div className="space-y-1 max-w-xs">
              {getRecentMessages().map((msg) => (
                <div key={msg.id} className="bg-black/50 rounded px-2 py-1 text-xs transition-opacity duration-300">
                  <span className="font-medium text-white/70">
                    {msg.playerName}:
                  </span>
                  <span className="text-white/60 ml-1">{msg.message}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Bottom Center Bar - Shield, Chat */}
        <div className="fixed bottom-4 left-1/2 transform -translate-x-1/2 z-30">
          <div className="flex items-center space-x-3 bg-black/50 rounded-3xl px-4 py-1.5">
            <div className="flex flex-col gap-1 text-white/90">
              <div className="flex items-center space-x-1.5">
                <Heart size={14} className={getHealthColor(healthInfo)} />
                <span className="text-sm font-bold tabular-nums w-7 text-right">{healthInfo}</span>
                <div className="w-24 sm:w-40 h-2 bg-white/10 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${getHealthBarColor(healthInfo)}`}
                    style={{ width: `${Math.max(0, Math.min(100, healthInfo))}%` }}
                  />
                </div>
              </div>
              {/* Mana: fireballs and traps spend it, blocked hits drain the shield's share of it. */}
              <div className="flex items-center space-x-1.5">
                <Droplet size={14} style={{ color: MANA_COLOR }} />
                <span className="text-sm font-bold tabular-nums w-7 text-right">{Math.floor(mana)}</span>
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

            <div className="flex items-center space-x-1.5">
              <Shield size={14} className={shieldUp ? 'text-sky-300' : 'text-white/40'} />
              <span className={`text-xs ${shieldUp ? 'font-bold text-sky-300' : 'text-white/50'}`}>
                {shieldUp ? 'SHIELD UP' : isTouch ? 'hold shield' : 'hold right mouse'}
              </span>
            </div>

            <div className="w-px h-4 bg-white/15" />

            <div className="flex items-center space-x-1 text-white/40">
              <MessageCircle size={12} />
              <span className="text-xs">C</span>
            </div>
          </div>
        </div>

        {/* Chat Panel */}
        {showChat && (
          <div className="fixed bottom-4 left-1/2 transform -translate-x-1/2 w-96 z-40">
            <div className="mb-2 space-y-1 max-h-32 overflow-y-auto">
              {chatMessages.slice(-4).map((msg) => (
                <div key={msg.id} className="bg-black/60 rounded px-2 py-1 text-xs">
                  <span className="font-medium">
                    {msg.playerName}:
                  </span>
                  <span className="text-white/80 ml-1">{msg.message}</span>
                </div>
              ))}
            </div>

            <div className="bg-black/80 rounded-lg p-2 border border-white/20">
              <input
                ref={chatInputRef}
                type="text"
                value={chatMessage}
                onChange={(e) => setChatMessage(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSendMessage();
                  }
                }}
                onFocus={() => {
                  console.log('Input focused');
                        }}
                onBlur={() => console.log('Input blurred')}
                placeholder="Say something..."
                className="w-full bg-transparent text-white text-sm placeholder-white/50 focus:outline-none"
                autoFocus
              />
            </div>
          </div>
        )}

        {/* Death Screen — a corner toast, not a full-screen block, so the
            killcam (spectating whoever killed you) stays visible behind it */}
        {isPlayerDead?.current && (
          <div className="fixed top-6 left-1/2 -translate-x-1/2 z-50 pointer-events-none">
            <div className="bg-black/60 rounded-lg px-5 py-2.5 border border-red-500/30 flex items-center gap-2.5">
              <div className="w-3.5 h-3.5 border-2 border-red-400/30 border-t-red-500 rounded-full animate-spin" />
              <h1 className="text-white text-sm font-light tracking-wide">
                Eliminated{killerName ? <span className="text-white/60"> by {killerName}</span> : null}
              </h1>
            </div>
          </div>
        )}

        {/* Crosshair */}
        {!isPlayerDead?.current && <Crosshair ref={crosshairRef} />}

        {/* Touch controls + chat/scoreboard shortcuts (no keyboard on touch) */}
        {isTouch && (
          <>
            <TouchControls />
            <div
              className="fixed z-40 flex gap-2"
              style={{ top: 'calc(env(safe-area-inset-top) + 0.5rem)', left: '50%', transform: 'translateX(-50%) translateY(2.25rem)' }}
            >
              <button
                type="button"
                aria-label="Chat"
                className="w-10 h-10 rounded-full bg-black/40 border border-white/20 flex items-center justify-center text-white/80 active:bg-white/20"
                onClick={() => {
                  setShowChat((prev) => !prev);
                  setChatMessage('');
                }}
              >
                <MessageCircle size={18} />
              </button>
              <button
                type="button"
                aria-label="Scoreboard"
                className="w-10 h-10 rounded-full bg-black/40 border border-white/20 flex items-center justify-center text-white/80 active:bg-white/20"
                onClick={() => setShowScoreboard((prev) => !prev)}
              >
                <Users size={18} />
              </button>

            </div>
          </>
        )}


        {/* Settings: gear at top centre on every device (P on desktop). */}
        <div
          className="fixed z-40"
          style={isTouch
            ? { top: 'calc(env(safe-area-inset-top) + 0.5rem)', left: 'calc(50% + 52px)', transform: 'translateY(2.25rem)' }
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
                </div>
              </div>
            )}

        {/* Room Info - Subtle Bottom Left */}
        <div className="fixed bottom-2 left-2 z-30">
          <div className="text-xs text-white/40 space-y-0.5">
            <div>Room: {roomId || 'N/A'}</div>
            <div>ID: {userid || 'N/A'}</div>
          </div>
        </div>
      </>
    );
  }
);

export default GameInfo;