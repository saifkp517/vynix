"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { Users, Trophy, Settings, X, Lock, Swords, Loader2, ChevronLeft, ChevronRight, GraduationCap } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { useMatchmaking, MATCH_SIZE } from "@/hooks/useMatchmaking";
import { usePlayerStore } from "@/hooks/usePlayerStore";
import { useAccountStore } from "@/hooks/useAccountStore";
import { AccountDialog, type AccountMode } from "@/components/account/AccountDialog";
import { useFriendsStore, useLobbyConnection } from "@/hooks/useFriendsStore";
import { FriendsDialog } from "@/components/lobby/FriendsDialog";
import { CreateRoomDialog } from "@/components/lobby/CreateRoomDialog";
import { PublicRoomsDialog } from "@/components/lobby/PublicRoomsDialog";
import { WaitingRoom } from "@/components/lobby/WaitingRoom";
import { ModePicker } from "@/components/lobby/ModePicker";
import { RolePicker } from "@/components/lobby/RolePicker";
import { requestGameFullscreen } from "@/lib/fullscreen";
import { SensitivitySlider } from "@/components/settings/SensitivitySlider";
import { useIsTouch } from "@/hooks/useIsTouch";
import {
  MIN_GRAPHICS_LEVEL,
  MAX_GRAPHICS_LEVEL,
  DEFAULT_GRAPHICS_LEVEL,
  getGraphicsLevel,
  setGraphicsLevel,
  getDistanceScale,
  RESOLUTION_STEPS,
  DEFAULT_RESOLUTION,
  getRenderResolution,
  setRenderResolution,
  getAntialias,
  setAntialias,
} from "@/lib/graphicsSettings";
import { markTutorialSeen, takeFindMatch, tutorialSeen } from "@/lib/tutorial/progress";

const LOBBY_TIPS = [
  "Staying away from fire for a while increases health over time.",
  "Try jumping on canopies to ambush enemies.",
  "Sometimes hits may not be detected on the system, due to network lag.",
  "Hold right mouse (or the shield button on touch) to raise your shield. It blocks hits from the front, but you can't shoot and you move slower.",
  "Enemy shield up? Attack from the sides, it only blocks the front.",
  "Wizard: aim for the body. A direct hit kills from any distance and earns bonus points, the edge of the blast barely hurts.",
  "Playing a Stomper? Get in close: your slam hits everyone around you, and the nearest take the most.",
  "Stomper: the farther you drop, the harder you hit. Leap off a treetop, hold fire to hang in the air, let go to slam.",
  "Health boxes always add to your health, with no limit. Every extra hundred shows as a dot above your bar.",
  "Dots over an enemy's bar mean extra health. Take them down and part of it spills for you to grab.",
  "Watch out for level 3 wizards: their fireballs do three times the damage, so a direct hit takes 300.",
];

// The forest key art + darkening scrim behind the menu and the desktop-only gate.
function ArenaBackdrop() {
  return (
    <div className="fixed inset-0 overflow-hidden">
      <div
        className="absolute inset-0 bg-cover bg-center scale-105"
        style={{ backgroundImage: "url('/images/background.png')" }}
      />
      <div className="absolute inset-0 bg-gradient-to-b from-black/70 via-black/45 to-black/85" />
      <div className="absolute inset-0 bg-black/20 backdrop-blur-[2px]" />
    </div>
  );
}

// Shared focus ring for dark-glass controls — an emerald ring offset off the
// panel so keyboard users always see where they are.
const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black/60";

const ACCOUNT_LINK = `rounded px-2 py-1 transition-colors enabled:hover:text-emerald-300 disabled:opacity-50 ${FOCUS_RING}`;

const ROOM_BUTTON = `rounded-full border border-white/[0.12] bg-white/[0.03] py-2.5 text-xs text-neutral-200 transition-colors enabled:hover:bg-white/[0.08] disabled:opacity-50 ${FOCUS_RING}`;

export default function GameLoadoutMenu() {
  return (
    <>
      <GameLoadoutMenuInner />
    </>
  );
}

function GameLoadoutMenuInner() {
  const {
    status: matchmakingStatus,
    isMatchmaking: isMatchMaking,
    roomId,
    players: lobbyPlayers,
    error: matchmakingError,
    findMatch,
    cancelMatch,
    clearError,
    room,
    roomStarted,
    isHost,
    createRoom,
    joinRoom,
    startRoom,
    setTeam,
    leaveRoom,
  } = useMatchmaking();

  const { username, setUsername, setDerivedUsername, restoreChoices } = usePlayerStore();
  useEffect(() => { restoreChoices(); }, [restoreChoices]);

  const { account, restore, logout } = useAccountStore();
  const [accountDialog, setAccountDialog] = useState<AccountMode | null>(null);
  useEffect(() => { void restore(); }, [restore]);
  useEffect(() => { clearError(); }, [account, clearError]);

  useLobbyConnection();
  const friendRequests = useFriendsStore((s) => s.incoming.length);
  const [panel, setPanel] = useState<"friends" | "create" | "rooms" | null>(null);
  // Being put in a room closes whichever dialog led there.
  useEffect(() => { if (room) setPanel(null); }, [room]);

  const enterFullscreenOnTouch = () => {
    if (window.matchMedia('(pointer: coarse)').matches) requestGameFullscreen();
  };
  const handleJoinRoom = async (id: string) => {
    enterFullscreenOnTouch();
    await joinRoom(id, username);
  };

  const [showSettings, setShowSettings] = useState(false);
  const [graphicsLevel, setGraphicsLevelState] = useState(DEFAULT_GRAPHICS_LEVEL);

  const [resolution, setResolutionState] = useState(DEFAULT_RESOLUTION);
  const [antialias, setAntialiasState] = useState(false);

  useEffect(() => {
    setGraphicsLevelState(getGraphicsLevel());
    setResolutionState(getRenderResolution());
    setAntialiasState(getAntialias());
  }, []);

  const handleResolutionChange = (r: number) => {
    setResolutionState(r);
    setRenderResolution(r);
  };

  const handleAntialiasChange = (on: boolean) => {
    setAntialiasState(on);
    setAntialias(on);
  };

  const handleGraphicsLevelChange = (level: number) => {
    setGraphicsLevelState(level);
    setGraphicsLevel(level);
  };

  const inLobby = isMatchMaking && !!roomId;

  // Default the callsign to a random Guest_ name so "Find Match" works without
  // typing anything. Runs in an effect, not at render, to avoid an SSR mismatch;
  // skipped when a name is already set so returning from a match keeps it.
  useEffect(() => {
    if (!usePlayerStore.getState().username) {
      setDerivedUsername(`Guest_${Math.random().toString(36).slice(2, 8)}`);
    }
  }, [setDerivedUsername]);

  // First visit: offer the tutorial until it is finished or waved away.
  const [offerTutorial, setOfferTutorial] = useState(false);
  useEffect(() => { setOfferTutorial(!tutorialSeen()); }, []);
  const dismissTutorial = () => {
    markTutorialSeen();
    setOfferTutorial(false);
  };

  // "Find Match" on the tutorial's last screen lands here.
  useEffect(() => {
    if (username && takeFindMatch()) findMatch(username);
  }, [username, findMatch]);

  const handleMatchmaking = () => {
    if (isMatchMaking) cancelMatch();
    else {
      // The tap is a real user gesture before the match starts: go fullscreen
      // + landscape now on touch devices (desktop requests it in the game page).
      enterFullscreenOnTouch();
      findMatch(username);
    }
  };

  return (
    <div className="h-[100svh] relative flex justify-center px-6 py-8 overflow-x-hidden overflow-y-auto">
      <ArenaBackdrop />

      {/* Settings modal — kept as a modal because the graphics panel needs
          protected focus; the locked nav items no longer open one. */}
      <AnimatePresence>
        {showSettings && (
          <motion.div
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            onClick={() => setShowSettings(false)}
          >
            <motion.div
              onClick={(e) => e.stopPropagation()}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98, y: 4 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            >
              <GraphicsSettingsCard
                level={graphicsLevel}
                onChange={handleGraphicsLevelChange}
                resolution={resolution}
                onResolutionChange={handleResolutionChange}
                antialias={antialias}
                onAntialiasChange={handleAntialiasChange}
                onClose={() => setShowSettings(false)}
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AccountDialog mode={accountDialog} onModeChange={setAccountDialog} />
      <FriendsDialog open={panel === "friends" && !!account} onClose={() => setPanel(null)} onJoin={handleJoinRoom} />
      <CreateRoomDialog open={panel === "create" && !!account} onClose={() => setPanel(null)} onCreate={createRoom} />
      <PublicRoomsDialog open={panel === "rooms"} onClose={() => setPanel(null)} onJoin={handleJoinRoom} />

      <AnimatePresence mode="wait">
        {room ? (
          <WaitingRoom
            key="room"
            room={room}
            players={lobbyPlayers}
            isHost={isHost}
            starting={roomStarted}
            onStart={() => {
              enterFullscreenOnTouch();
              return startRoom();
            }}
            onSetTeam={setTeam}
            onLeave={leaveRoom}
          />
        ) : inLobby ? (
          <LobbyPanel
            key="lobby"
            roomId={roomId!}
            players={lobbyPlayers}
            matchSize={MATCH_SIZE}
            status={matchmakingStatus}
            onCancel={handleMatchmaking}
          />
        ) : (
          <motion.div
            key="menu"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 m-auto w-full max-w-md" // m-auto: centred, and scrollable from the top on short screens
          >
            {/* Header */}
            <div className="text-center mb-6">
              <h1
                className="font-display text-4xl md:text-5xl font-medium text-white mb-1.5 leading-none"
                style={{ letterSpacing: "-0.04em" }}
              >
                Zentra<span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 to-teal-300">.io</span>
              </h1>
              <p className="text-neutral-300 text-sm font-normal tracking-wide">Enter the arena</p>
            </div>

            {/* Card */}
            <div className="rounded-3xl border border-white/[0.08] bg-white/[0.03] backdrop-blur-2xl shadow-[0_20px_60px_-15px_rgba(0,0,0,0.7)] p-5 sm:p-6 space-y-4">

              {/* Callsign input */}
              <div>
                <label htmlFor="callsign" className="sr-only">Callsign</label>
                <div className={`rounded-2xl border border-white/[0.08] bg-black/20 focus-within:border-emerald-400/50 transition-colors px-4 py-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-emerald-400/60`}>
                  <input
                    id="callsign"
                    type="text"
                    placeholder="Choose a callsign…"
                    value={username}
                    readOnly={!!account}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full text-sm text-center text-white bg-transparent focus:outline-none placeholder:text-neutral-400 font-normal"
                  />
                </div>
                {username && (
                  <p className="text-xs text-center text-neutral-400 mt-2 font-normal">
                    {account ? "Logged in as" : "Dropping in as"}{" "}
                    <span className="font-medium text-emerald-300">{username}</span>
                  </p>
                )}
                {matchmakingError && (
                  <p role="alert" className="text-xs text-center text-red-300 mt-2 font-normal">
                    {matchmakingError}
                  </p>
                )}
              </div>

              {offerTutorial && !isMatchMaking && (
                <div className="flex items-center gap-2 rounded-2xl border border-emerald-400/40 bg-emerald-400/10 px-3 py-2">
                  <p className="flex-1 text-xs text-neutral-200">New here? Learn the moves first.</p>
                  <Link href="/tutorial" onClick={enterFullscreenOnTouch} className={`rounded-full bg-emerald-400 px-3 py-1.5 text-xs font-semibold text-emerald-950 ${FOCUS_RING}`}>
                    Play tutorial
                  </Link>
                  <button type="button" aria-label="Dismiss" onClick={dismissTutorial} className={`rounded-full p-1 text-neutral-400 hover:text-white ${FOCUS_RING}`}>
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              <RolePicker disabled={isMatchMaking} />
              <ModePicker disabled={isMatchMaking} />

              {/* Matchmaking Button */}
              <button
                type="button"
                onClick={handleMatchmaking}
                className={`w-full group relative overflow-hidden rounded-full transition-transform hover:scale-[1.01] active:scale-[0.985] shadow-[0_10px_30px_-8px_rgba(16,185,129,0.5)] ${FOCUS_RING}`}
              >
                <div className="absolute inset-0 bg-gradient-to-r from-emerald-400 to-teal-300" />
                <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity bg-white/10" />
                <div className="relative px-6 py-3.5 flex items-center justify-center gap-2.5">
                  {isMatchMaking ? (
                    <>
                      <Loader2 className="h-4 w-4 text-emerald-950 animate-spin" />
                      <span className="font-display text-emerald-950 text-sm font-semibold tracking-wide">{matchmakingStatus}</span>
                    </>
                  ) : (
                    <>
                      <Swords className="h-4 w-4 text-emerald-950" />
                      <span className="font-display text-emerald-950 text-sm font-semibold tracking-wide">Find Match</span>
                    </>
                  )}
                </div>
              </button>

              {/* Player-made rooms. Hosting needs an account, so guests are asked to sign up. */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isMatchMaking}
                  onClick={() => (account ? setPanel("create") : setAccountDialog("signup"))}
                  className={ROOM_BUTTON}
                >
                  Create room
                </button>
                <button type="button" disabled={isMatchMaking} onClick={() => setPanel("rooms")} className={ROOM_BUTTON}>
                  Public rooms
                </button>
              </div>

              {isMatchMaking ? (
                <button type="button" disabled className={`w-full flex items-center justify-center gap-2 ${ROOM_BUTTON}`}>
                  <GraduationCap className="h-3.5 w-3.5" />
                  Tutorial
                </button>
              ) : (
                <Link href="/tutorial" onClick={enterFullscreenOnTouch} className={`w-full flex items-center justify-center gap-2 ${ROOM_BUTTON} hover:bg-white/[0.08]`}>
                  <GraduationCap className="h-3.5 w-3.5" />
                  Tutorial
                </Link>
              )}

              {/* Account: optional, so it stays below Find Match */}
              <div className="flex items-center justify-center gap-4 text-xs text-neutral-400">
                {account ? (
                  <button type="button" disabled={isMatchMaking} onClick={() => void logout()} className={ACCOUNT_LINK}>
                    Log out
                  </button>
                ) : (
                  <>
                    <button type="button" disabled={isMatchMaking} onClick={() => setAccountDialog("signup")} className={ACCOUNT_LINK}>
                      Sign up
                    </button>
                    <button type="button" disabled={isMatchMaking} onClick={() => setAccountDialog("login")} className={ACCOUNT_LINK}>
                      Log in
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Bottom navigation */}
            <nav className="flex items-center justify-center gap-8 pt-5">
              {[
                { icon: Trophy, label: "Leaderboard", key: "leaderboard", locked: true, onClick: undefined, badge: 0 },
                { icon: Users, label: "Friends", key: "friends", locked: isMatchMaking, onClick: () => (account ? setPanel("friends") : setAccountDialog("signup")), badge: friendRequests },
                { icon: Settings, label: "Settings", key: "settings", locked: false, onClick: () => setShowSettings(true), badge: 0 },
              ].map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={item.onClick}
                  disabled={item.locked}
                  title={item.onClick ? item.label : `${item.label} — coming after beta`}
                  aria-label={item.badge ? `${item.label}, ${item.badge} new requests` : undefined}
                  className={`relative group flex flex-col items-center gap-1.5 transition-transform enabled:hover:-translate-y-0.5 disabled:cursor-not-allowed rounded-xl ${FOCUS_RING}`}
                >
                  <div className="relative p-2.5 rounded-full bg-white/[0.03] border border-white/[0.08] transition-colors group-enabled:group-hover:border-emerald-400/30 group-enabled:group-hover:bg-emerald-400/10 group-disabled:opacity-45">
                    <item.icon className="h-4 w-4 text-neutral-300 transition-colors group-enabled:group-hover:text-emerald-300" />
                    {item.badge > 0 && (
                      <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-400 px-1 text-[10px] font-semibold text-emerald-950">
                        {item.badge}
                      </span>
                    )}
                    {!item.onClick && (
                      <Lock className="h-2 w-2 text-amber-300 absolute -top-1 -right-1 bg-neutral-900 rounded-full p-0.5" />
                    )}
                  </div>
                  <span className="text-neutral-400 text-[10px] font-normal tracking-wide transition-colors group-enabled:group-hover:text-emerald-300 group-disabled:opacity-70">
                    {item.label}
                  </span>
                </button>
              ))}
            </nav>

            {/* Footer */}
            <p className="text-center mt-5 text-neutral-500 text-[11px] font-normal tracking-wide">
              Season 1 · Open beta — Leaderboard coming soon
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

const QUALITY_PRESET_NAMES = ["Very Low", "Low", "Medium", "High", "Ultra"];

// A settings row in the style of a console shooter's video menu: label on the
// left, current value on the right flanked by ‹ › steppers, with a meter under
// the value showing where it sits in its range. `onStep` omitted = read-only
// row (a derived value the player doesn't set directly).
function SettingRow({
  label,
  value,
  fill,
  onStep,
  hint,
}: {
  label: string;
  value: string;
  fill: number;
  onStep?: (delta: number) => void;
  hint?: string;
}) {
  const interactive = !!onStep;

  return (
    <div
      className={`group flex items-center justify-between gap-6 px-6 py-4 border-l-2 transition-colors ${
        interactive
          ? "border-transparent hover:border-emerald-400/60 hover:bg-white/[0.04]"
          : "border-transparent"
      }`}
    >
      <div className="min-w-0">
        <p className={`text-sm font-normal ${interactive ? "text-neutral-100" : "text-neutral-400"}`}>
          {label}
        </p>
        {hint && <p className="text-[10px] text-neutral-500 font-normal mt-0.5">{hint}</p>}
      </div>

      <div className="flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={() => onStep?.(-1)}
          disabled={!interactive}
          aria-label={`Decrease ${label}`}
          className="p-1 rounded text-neutral-400 enabled:hover:text-emerald-300 disabled:opacity-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>

        <div className="w-[104px]">
          <div className="border-l border-white/20 pl-3">
            <p
              className={`text-xs font-normal tabular-nums ${
                interactive ? "text-white" : "text-neutral-400"
              }`}
            >
              {value}
            </p>
          </div>
          <div className="h-[2px] mt-1.5 ml-3 bg-white/[0.1] overflow-hidden">
            <div
              className={`h-full transition-all duration-200 ${
                interactive ? "bg-gradient-to-r from-emerald-400 to-teal-300" : "bg-neutral-500"
              }`}
              style={{ width: `${Math.round(fill * 100)}%` }}
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => onStep?.(1)}
          disabled={!interactive}
          aria-label={`Increase ${label}`}
          className="p-1 rounded text-neutral-400 enabled:hover:text-emerald-300 disabled:opacity-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function GraphicsSettingsCard({
  level,
  onChange,
  resolution,
  onResolutionChange,
  antialias,
  onAntialiasChange,
  onClose,
}: {
  level: number;
  onChange: (level: number) => void;
  resolution: number;
  onResolutionChange: (r: number) => void;
  antialias: boolean;
  onAntialiasChange: (on: boolean) => void;
  onClose: () => void;
}) {
  const resIndex = Math.max(0, RESOLUTION_STEPS.indexOf(resolution));
  const stepResolution = (delta: number) => {
    const next = Math.min(RESOLUTION_STEPS.length - 1, Math.max(0, resIndex + delta));
    if (next !== resIndex) onResolutionChange(RESOLUTION_STEPS[next]);
  };
  const step = (delta: number) => {
    const next = Math.min(MAX_GRAPHICS_LEVEL, Math.max(MIN_GRAPHICS_LEVEL, level + delta));
    if (next !== level) onChange(next);
  };

  const range = MAX_GRAPHICS_LEVEL - MIN_GRAPHICS_LEVEL;
  const fill = (level - MIN_GRAPHICS_LEVEL) / range;
  const isTouch = useIsTouch();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Graphics settings"
      className="bg-neutral-900/95 backdrop-blur-xl rounded-2xl border border-white/[0.08] shadow-[0_24px_70px_-20px_rgba(0,0,0,0.8)] max-w-lg w-full my-auto max-h-[calc(100svh-2rem)] overflow-y-auto"
    >
      {/* Tab bar */}
      <div className="flex items-center justify-between px-6 pt-5 border-b border-white/[0.08]">
        <div className="flex items-end">
          <span className="relative text-[11px] uppercase tracking-[0.2em] text-white font-medium pb-3">
            Quality
            <span className="absolute left-0 right-0 -bottom-px h-[2px] bg-gradient-to-r from-emerald-400 to-teal-300" />
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 mb-2 rounded hover:bg-white/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70"
          aria-label="Close settings"
        >
          <X className="h-4 w-4 text-neutral-300" />
        </button>
      </div>

      {/* Section header */}
      <div className="px-6 pt-6 pb-2">
        <p className="text-[10px] uppercase tracking-[0.18em] text-neutral-400 font-medium">
          Details &amp; Textures
        </p>
      </div>
      <div className="h-px mx-6 bg-white/[0.08]" />

      <div className="py-2">
        <SettingRow
          label="Graphics Quality"
          value={QUALITY_PRESET_NAMES[level - MIN_GRAPHICS_LEVEL]}
          fill={fill}
          onStep={step}
          hint="Draw distance: more ground and trees loaded ahead"
        />
        <SettingRow
          label="Draw Distance"
          value={`${Math.round(getDistanceScale(level) * 100)}%`}
          fill={fill}
          hint="Derived from quality"
        />
        <SettingRow
          label="Render Resolution"
          value={`${Math.round(resolution * 100)}%`}
          fill={resIndex / (RESOLUTION_STEPS.length - 1)}
          onStep={stepResolution}
        />
        <SettingRow
          label="Anti-Aliasing"
          value={antialias ? "On" : "Off"}
          fill={antialias ? 1 : 0}
          onStep={(delta) => onAntialiasChange(delta > 0)}
          hint="Smooth edges, for some extra GPU work"
        />
      </div>

      {/* Controls: sensitivity applies instantly (no reload, no next-match wait) */}
      <div className="px-6 pt-4 pb-2">
        <p className="text-[10px] uppercase tracking-[0.18em] text-neutral-400 font-medium">
          Controls
        </p>
      </div>
      <div className="h-px mx-6 bg-white/[0.08]" />
      <div className="py-1">
        {isTouch ? (
          <>
            <SensitivitySlider kind="touch" label="Touch look sensitivity" />
            <SensitivitySlider kind="mouse" label="Mouse look sensitivity" />
          </>
        ) : (
          <>
            <SensitivitySlider kind="mouse" label="Mouse look sensitivity" />
            <SensitivitySlider kind="touch" label="Touch look sensitivity" />
          </>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between px-6 py-4 border-t border-white/[0.08] bg-black/20">
        <p className="text-[10px] text-neutral-400 font-normal">
          Quality: lower = higher FPS. Sensitivity: instant
        </p>
        <p className="text-[10px] text-neutral-500 font-normal">
          Quality applies next match
        </p>
      </div>
    </div>
  );
}

function LobbyPanel({
  roomId,
  players,
  matchSize,
  status,
  onCancel,
}: {
  roomId: string;
  players: { socketId: string; username: string }[];
  matchSize: number;
  status: string;
  onCancel: () => void;
}) {
  const filled = Math.min(players.length, matchSize);
  const isFull = filled >= matchSize;
  const slots = useMemo(() => Array.from({ length: matchSize }), [matchSize]);
  const tip = useMemo(() => LOBBY_TIPS[Math.floor(Math.random() * LOBBY_TIPS.length)], []);

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -12 }}
      transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
      className="relative z-10 m-auto w-full max-w-lg"
    >
      <div className="rounded-3xl border border-white/[0.08] bg-white/[0.03] backdrop-blur-2xl shadow-[0_20px_60px_-15px_rgba(0,0,0,0.7)] p-5 sm:p-6">
        <div className="text-center mb-5">
          <p className="text-neutral-400 text-[10px] uppercase tracking-[0.3em] mb-1.5 font-normal">Lobby</p>
          <h2 className="font-display text-2xl font-medium text-white flex items-center justify-center gap-2" style={{ letterSpacing: "-0.02em" }}>
            {isFull ? (
              <span className="text-emerald-300">{status}</span>
            ) : (
              <>
                Waiting for players
                <span className="inline-flex gap-1" aria-hidden="true">
                  <span className="w-1.5 h-1.5 bg-emerald-300 rounded-full animate-dot-bounce" style={{ animationDelay: "0ms" }} />
                  <span className="w-1.5 h-1.5 bg-emerald-300 rounded-full animate-dot-bounce" style={{ animationDelay: "150ms" }} />
                  <span className="w-1.5 h-1.5 bg-emerald-300 rounded-full animate-dot-bounce" style={{ animationDelay: "300ms" }} />
                </span>
              </>
            )}
          </h2>
        </div>

        {/* Progress */}
        <div className="mb-5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] text-neutral-400 uppercase tracking-wider font-normal">Players</span>
            <span className="font-display text-sm font-medium text-white tabular-nums">{filled}/{matchSize}</span>
          </div>
          <div className="h-1.5 rounded-full bg-black/30 border border-white/[0.08] overflow-hidden">
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-teal-300"
              animate={{ width: `${(filled / matchSize) * 100}%` }}
              transition={{ duration: 0.4, ease: "easeOut" }}
            />
          </div>
        </div>

        {/* Player slots */}
        <div className="grid grid-cols-5 gap-2.5 mb-5">
          {slots.map((_, i) => {
            const player = players[i];
            return (
              <div key={i} className="flex flex-col items-center gap-1.5">
                <div
                  className={`relative w-11 h-11 rounded-2xl flex items-center justify-center border transition-all ${
                    player
                      ? "bg-emerald-400/10 border-emerald-400/30"
                      : "bg-white/[0.02] border-white/[0.08] border-dashed"
                  }`}
                >
                  <AnimatePresence>
                    {player && (
                      <motion.div
                        initial={{ scale: 0, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ type: "spring", stiffness: 300, damping: 18 }}
                        className="font-display text-xs font-medium text-emerald-300"
                      >
                        {player.username?.slice(0, 2).toUpperCase() ?? "??"}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
                <span className="text-[9px] text-neutral-400 max-w-[44px] truncate font-normal">
                  {player ? player.username : "Open"}
                </span>
              </div>
            );
          })}
        </div>

        {/* Recent join feed */}
        <div className="mb-4 h-6 overflow-hidden text-center" aria-live="polite">
          <AnimatePresence mode="popLayout">
            {players.length > 0 && (
              <motion.p
                key={players[players.length - 1]?.socketId}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.3 }}
                className="text-xs text-neutral-300 font-normal"
              >
                <span className="font-medium text-emerald-300">
                  {players[players.length - 1]?.username}
                </span>{" "}
                joined the room
              </motion.p>
            )}
          </AnimatePresence>
        </div>

        {/* Loading tip */}
        <div className="mb-6 text-center">
          <p className="text-[10px] text-neutral-400 uppercase tracking-[0.2em] mb-1.5 font-normal">Tip</p>
          <p className="text-xs text-neutral-300 font-normal">{tip}</p>
        </div>

        <button
          type="button"
          onClick={onCancel}
          disabled={isFull}
          className={`w-full rounded-full border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.06] disabled:opacity-40 disabled:cursor-not-allowed transition-colors py-3 text-xs font-normal text-neutral-200 tracking-wide ${FOCUS_RING}`}
        >
          {isFull ? "Launching…" : "Cancel"}
        </button>
      </div>
    </motion.div>
  );
}
