// The end of a match, eased in instead of slammed in:
//   0s    the frozen frame dims and the timer sits at 00:00, glowing red
//   1.2s  "GAME OVER" rises in
//   3.8s  the title lifts away and the standings menu fades in
import React, { useEffect, useState } from 'react';
import GameOverScreen from './GameOverScreen';
import { TeamScore } from './TeamScore';

const LAST_MINUTE_MS = 60_000;
const TITLE_AT_MS = 1200;
const MENU_AT_MS = 3800;

function fmt(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Top-centre match clock, between the two teams' points if there are teams. In the last minute it grows and glows red; the last 10s pulse. */
export function MatchTimer({ remainingMs }: { remainingMs: number }) {
  const urgent = remainingMs <= LAST_MINUTE_MS;
  const final = remainingMs <= 10_000;
  return (
    <div className="fixed top-2 left-1/2 -translate-x-1/2 z-30 pointer-events-none flex items-center gap-2">
      <TeamScore team="blue" />
      <div
        className={`rounded-full transition-all duration-500 ${
          urgent ? 'bg-black/60 px-5 py-1.5 border border-red-500/50' : 'bg-black/50 px-3 py-1'
        }`}
        style={urgent ? { boxShadow: '0 0 18px rgba(239,68,68,0.55)' } : undefined}
      >
        <span
          className={`font-bold tabular-nums transition-all duration-500 ${
            urgent ? 'text-2xl text-red-400' : 'text-sm font-medium text-white/90'
          } ${final ? 'animate-pulse' : ''}`}
          style={urgent ? { textShadow: '0 0 10px rgba(248,113,113,0.9), 0 0 22px rgba(239,68,68,0.7)' } : undefined}
        >
          {fmt(remainingMs)}
        </span>
      </div>
      <TeamScore team="orange" />
    </div>
  );
}

export function GameOverSequence({ currentUserId, onExit }: { currentUserId: string | null; onExit: () => void }) {
  const [phase, setPhase] = useState<'settle' | 'title' | 'menu'>('settle');
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true));
    const t1 = setTimeout(() => setPhase('title'), TITLE_AT_MS);
    const t2 = setTimeout(() => setPhase('menu'), MENU_AT_MS);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);

  const showTitle = phase !== 'settle';
  const menu = phase === 'menu';

  return (
    <>
      {/* Dim + vignette over the frozen last frame, deepening as the sequence goes on */}
      <div
        className="fixed inset-0 z-40 pointer-events-none transition-opacity ease-out"
        style={{
          opacity: entered ? (menu ? 1 : 0.7) : 0,
          transitionDuration: menu ? '800ms' : '1200ms',
          background: 'radial-gradient(ellipse at center, rgba(0,0,0,0.35) 30%, rgba(0,0,0,0.85) 100%)',
        }}
      />

      {/* Timer stays up at 00:00 until the menu takes over */}
      <div className={`transition-opacity duration-500 ${menu ? 'opacity-0' : 'opacity-100'}`}>
        <MatchTimer remainingMs={0} />
      </div>

      {/* GAME OVER title */}
      <div className="fixed inset-0 z-50 flex items-center justify-center pointer-events-none">
        <h1
          className="font-black uppercase tracking-[0.25em] text-white text-5xl sm:text-7xl transition-all ease-out"
          style={{
            opacity: showTitle && !menu ? 1 : 0,
            transform: menu
              ? 'translateY(-40px) scale(0.9)'
              : showTitle
                ? 'translateY(0) scale(1)'
                : 'translateY(24px) scale(1.08)',
            transitionDuration: menu ? '600ms' : '900ms',
            textShadow: '0 0 24px rgba(239,68,68,0.75), 0 0 60px rgba(239,68,68,0.4)',
          }}
        >
          Game Over
        </h1>
      </div>

      {menu && <FadeIn><GameOverScreen currentUserId={currentUserId} onExit={onExit} /></FadeIn>}
    </>
  );
}

// Opacity only: a transform on this wrapper would trap the menu's fixed overlay inside it.
function FadeIn({ children }: { children: React.ReactNode }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className="transition-opacity duration-500 ease-out" style={{ opacity: shown ? 1 : 0 }}>
      {children}
    </div>
  );
}
