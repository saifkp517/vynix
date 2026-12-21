"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Canvas, useFrame } from "@react-three/fiber";
import { Howler } from "howler";
import { ArrowLeft, Loader2, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { Vector3 } from "three";

import type { Vegetation } from "@/app/types/types";
import FireballRenderer from "@/components/game-components/fireball/FireballRenderer";
import StompRenderer from "@/components/game-components/stomper/StompRenderer";
import Ground from "@/components/game-components/ground/Ground";
import { PotionBoxes } from "@/components/game-components/potions/PotionBoxes";
import { RING, SMALL } from "@/components/lobby/LobbyDialog";
import { getGraphicsLevel, getRenderResolution, getViewDistance } from "@/lib/graphicsSettings";
import { TEAM_COLOR, TEAM_NAME, TEAMS } from "../../../shared/teams";
import { fetchReplay, ReplayError, type Replay } from "@/lib/replay";
import { stopAllSounds } from "@/lib/sound";
import { loadKey } from "@/lib/stats";
import { CameraRig, type CameraMode } from "./CameraRig";
import { ReplayEngine, useReplayStore } from "./engine";
import { ReplayWizard } from "./ReplayWizard";

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];
const SKIP_MS = 5000;
const KILLS_SHOWN = 5;
const MODES: { id: CameraMode; label: string }[] = [
  { id: "follow", label: "Follow" },
  { id: "shoulder", label: "Their view" },
  { id: "free", label: "Free" },
];
const PANEL = "rounded-2xl border border-white/[0.1] bg-neutral-950/75 text-neutral-100 backdrop-blur";

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Loads a match, then plays it. */
export default function ReplayViewer({ matchId }: { matchId: string }) {
  const [loaded, setLoaded] = useState<{ engine: ReplayEngine; trees: Vegetation[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const key = loadKey();
    if (!key) {
      setError("Open the stats page and enter the stats key first, then come back to this replay.");
      return;
    }
    const abort = new AbortController();
    let engine: ReplayEngine | undefined;
    Promise.all([
      fetchReplay(key, matchId, abort.signal),
      fetch("/api/data", { signal: abort.signal }).then((r) => r.json() as Promise<Vegetation[]>),
    ])
      .then(([replay, trees]) => {
        if (abort.signal.aborted) return;
        engine = new ReplayEngine(replay);
        setLoaded({ engine, trees });
      })
      .catch((err) => {
        if (abort.signal.aborted) return;
        console.error(err);
        setError(err instanceof ReplayError ? err.message : "This replay couldn’t be opened.");
      });
    return () => {
      abort.abort();
      engine?.dispose();
      stopAllSounds();
      Howler.mute(false);
    };
  }, [matchId]);

  if (loaded) return <Playback {...loaded} />;
  return (
    <main className="flex min-h-svh items-center justify-center bg-neutral-950 px-4 text-neutral-100">
      {error ? (
        <div role="alert" className="max-w-sm space-y-4 text-sm">
          <p>{error}</p>
          <Link href="/stats" className={`${SMALL} inline-block hover:text-emerald-300`}>Back to stats</Link>
        </div>
      ) : (
        <p role="status" className="flex items-center gap-2 text-sm text-neutral-300">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading replay…
        </p>
      )}
    </main>
  );
}

function Clock({ engine }: { engine: ReplayEngine }) {
  useFrame((_, dt) => engine.advance(Math.min(dt, 0.1)));
  return null;
}

const ignore = () => {};

function Playback({ engine, trees }: { engine: ReplayEngine; trees: Vegetation[] }) {
  const { players } = engine.replay;
  const [mode, setMode] = useState<CameraMode>("follow");
  const [targetId, setTargetId] = useState<string | null>(() => players[0]?.id ?? null);
  const first = players[0]?.track.values;
  const start = useMemo(() => new Vector3(first?.[0] ?? 0, (first?.[1] ?? 0) + 8, first?.[2] ?? 0), [first]);
  const focusRef = useRef(start.clone());
  const follow = useCallback((id: string) => {
    setTargetId(id);
    setMode((m) => (m === "free" ? "follow" : m));
  }, []);

  return (
    <main className="fixed inset-0 overflow-hidden bg-neutral-950">
      <Canvas
        gl={{ antialias: true, powerPreference: "high-performance" }}
        dpr={getRenderResolution()}
        camera={{ position: start.toArray(), fov: 75, near: 0.1, far: getViewDistance(getGraphicsLevel()) }}
      >
        <Clock engine={engine} />
        <ambientLight intensity={0.5} />
        <Ground playerCenterRef={focusRef} vegetationPositions={trees} addObstacleRef={ignore} removeObstacleRef={ignore}>
          {players.map((p) => (
            <ReplayWizard key={p.id} player={p} engine={engine} followed={mode !== "free" && p.id === targetId} />
          ))}
          <FireballRenderer rate={engine.rate} />
          <StompRenderer rate={engine.rate} />
          <PotionBoxes />
        </Ground>
        <CameraRig engine={engine} mode={mode} targetId={targetId} focusRef={focusRef} />
      </Canvas>
      <Overlay engine={engine} mode={mode} onMode={setMode} targetId={targetId} onFollow={follow} />
    </main>
  );
}

function Overlay({ engine, mode, onMode, targetId, onFollow }: {
  engine: ReplayEngine;
  mode: CameraMode;
  onMode: (mode: CameraMode) => void;
  targetId: string | null;
  onFollow: (id: string) => void;
}) {
  const { header } = engine.replay;
  return (
    // Lets drags through to the canvas, except on the panels themselves.
    <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between gap-3 p-3 [&_a]:pointer-events-auto [&_button]:pointer-events-auto">
      <div className="flex min-h-0 items-start justify-between gap-3">
        <div className={`${PANEL} flex items-center gap-3 px-3 py-2 text-sm`}>
          <Link href="/stats" className={`flex items-center gap-1.5 rounded hover:text-emerald-300 ${RING}`}>
            <ArrowLeft className="h-4 w-4" aria-hidden /> Stats
          </Link>
          <span className="hidden text-neutral-300 sm:inline">
            {header.kind === "quick" ? "Quick match" : "Player-made room"},{" "}
            {new Date(header.startedAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
          </span>
        </div>
        <div className="flex min-h-0 w-52 flex-col gap-3 sm:w-64">
          <Players replay={engine.replay} targetId={mode === "free" ? null : targetId} onFollow={onFollow} />
          <Kills />
        </div>
      </div>
      <Controls engine={engine} mode={mode} onMode={onMode} />
    </div>
  );
}

function Players({ replay, targetId, onFollow }: { replay: Replay; targetId: string | null; onFollow: (id: string) => void }) {
  const states = useReplayStore((s) => s.players);
  const teamScores = useReplayStore((s) => s.teamScores);
  const rows = replay.players
    .filter((p) => states[p.id]?.present)
    .sort((a, b) => states[b.id].score - states[a.id].score || states[b.id].kills - states[a.id].kills);
  return (
    <details open className={`${PANEL} pointer-events-auto max-h-[45svh] overflow-y-auto p-2 text-sm`}>
      <summary className={`cursor-pointer rounded px-2 py-1 text-xs text-neutral-300 ${RING}`}>Players: click one to follow</summary>
      {teamScores && (
        <p className="flex justify-between px-2 py-1 font-semibold tabular-nums">
          {TEAMS.map((t) => <span key={t} style={{ color: TEAM_COLOR[t] }}>{TEAM_NAME[t]} {teamScores[t]}</span>)}
        </p>
      )}
      <ul>
        {rows.map(({ id, name }) => {
          const s = states[id];
          return (
            <li key={id}>
              <button
                type="button"
                aria-pressed={id === targetId}
                onClick={() => onFollow(id)}
                className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-white/10 aria-pressed:bg-emerald-400/15 aria-pressed:text-emerald-300 ${RING} ${s.dead ? "opacity-50" : ""}`}
              >
                <span className="min-w-0 flex-1 truncate" style={s.team && { color: TEAM_COLOR[s.team] }}>{name}</span>
                <span className="tabular-nums text-xs text-neutral-300" title="Kills / deaths / assists">
                  {s.kills}/{s.deaths}/{s.assists}
                </span>
                <span className="w-10 text-right tabular-nums" title="Score">{s.score}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function Kills() {
  const kills = useReplayStore((s) => s.kills);
  if (!kills.length) return null;
  return (
    <ul aria-label="Latest kills" className={`${PANEL} hidden space-y-1 px-4 py-3 text-xs sm:block`}>
      {kills.slice(-KILLS_SHOWN).reverse().map((k) => (
        <li key={`${k.t}-${k.victim}`} className="flex gap-2">
          <span className="tabular-nums text-neutral-400">{clock(k.t)}</span>
          <span className="min-w-0 truncate">
            {k.killer} <span className="text-neutral-400">killed</span> {k.victim}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Controls({ engine, mode, onMode }: { engine: ReplayEngine; mode: CameraMode; onMode: (mode: CameraMode) => void }) {
  const { events, durationMs } = engine.replay;
  const time = useReplayStore((s) => s.time);
  const playing = useReplayStore((s) => s.playing);
  const speed = useReplayStore((s) => s.speed);
  const [muted, setMuted] = useState(false);
  const deaths = useMemo(() => events.filter((e) => e.name === "playerDead"), [events]);

  const toggle = useCallback(() => {
    if (engine.time >= durationMs) engine.seek(0); // play again
    useReplayStore.setState((s) => ({ playing: !s.playing }));
  }, [engine, durationMs]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A focused button or slider already does something with these keys.
      if (e.target instanceof HTMLElement && e.target.closest("button, a, input, summary")) return;
      if (e.code === "Space") toggle();
      else if (e.code === "ArrowLeft") engine.seek(engine.time - SKIP_MS);
      else if (e.code === "ArrowRight") engine.seek(engine.time + SKIP_MS);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [engine, toggle]);

  const mute = () => {
    Howler.mute(!muted);
    setMuted(!muted);
  };

  return (
    <div className={`${PANEL} pointer-events-auto mx-auto w-full max-w-4xl space-y-2 px-4 py-3`}>
      <div className="flex items-center gap-3">
        <button type="button" onClick={toggle} aria-label={playing ? "Pause" : "Play"} className={`rounded-full bg-emerald-400 p-2 text-emerald-950 ${RING}`}>
          {playing ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
        </button>
        <div className="relative flex-1 pt-2">
          {/* A tick for every kill, to find the action. */}
          <div aria-hidden className="absolute inset-x-2 top-0 h-2">
            {deaths.map((d, i) => (
              <span key={i} className="absolute h-2 w-0.5 bg-red-400" style={{ left: `${(d.t / durationMs) * 100}%` }} />
            ))}
          </div>
          <input
            type="range"
            min={0}
            max={durationMs}
            step={100}
            value={time}
            onChange={(e) => engine.seek(Number(e.target.value))}
            aria-label="Position in the match"
            aria-valuetext={`${clock(time)} of ${clock(durationMs)}`}
            className={`block w-full cursor-pointer rounded accent-emerald-400 ${RING}`}
          />
        </div>
        <span className="shrink-0 text-sm tabular-nums">{clock(time)} / {clock(durationMs)}</span>
        <button type="button" onClick={mute} aria-label={muted ? "Turn sound on" : "Turn sound off"} className={`rounded p-1.5 hover:bg-white/10 ${RING}`}>
          {muted ? <VolumeX className="h-4 w-4" aria-hidden /> : <Volume2 className="h-4 w-4" aria-hidden />}
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Choice label="Camera">
          {MODES.map((m) => (
            <Option key={m.id} on={mode === m.id} onClick={() => onMode(m.id)}>{m.label}</Option>
          ))}
        </Choice>
        <p className="hidden text-xs text-neutral-300 md:block">
          {mode === "free" ? "Drag to look, WASD to fly, E/Q up and down, Shift faster" : mode === "follow" ? "Drag to circle, scroll to zoom" : "Looks where they aim"}
        </p>
        <Choice label="Speed">
          {SPEEDS.map((s) => (
            <Option key={s} on={speed === s} onClick={() => useReplayStore.setState({ speed: s })}>{s}×</Option>
          ))}
        </Choice>
      </div>
    </div>
  );
}

function Choice({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex overflow-hidden rounded-full border border-white/[0.12]">
      {children}
    </div>
  );
}

function Option({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={(e) => {
        onClick();
        e.currentTarget.blur(); // so WASD and Space go to the replay
      }}
      className="px-2.5 py-1 text-xs text-neutral-200 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400/70 aria-pressed:bg-emerald-400/15 aria-pressed:font-semibold aria-pressed:text-emerald-300"
    >
      {children}
    </button>
  );
}
