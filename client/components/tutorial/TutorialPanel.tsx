// The tutorial's screens over the game: the goal panel, the role choice before
// the final fight and the last screen. Laid out for a phone held sideways too,
// clear of the crosshair and the touch buttons.
import React from 'react';
import { Check, Flame, Footprints, Swords } from 'lucide-react';

import type { Snapshot } from '@/lib/tutorial/runner';
import type { Role } from '../../../shared/roles';

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70';

// A click here must not reach the game: it would fire, or take the mouse back.
const keepFromGame = {
  onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
  onClick: (e: React.MouseEvent) => e.stopPropagation(),
  onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
};

const QUIET_BUTTON = `pointer-events-auto rounded-full border border-white/20 bg-black/40 px-3 py-1.5 text-[11px] text-neutral-200 hover:bg-white/15 active:bg-white/20 ${FOCUS_RING}`;
const MAIN_BUTTON = `flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-emerald-400 to-teal-300 px-6 py-3 font-display text-sm font-semibold tracking-wide text-emerald-950 ${FOCUS_RING}`;

export function GoalPanel({ snapshot, isTouch, onSkip, onExit }: {
  snapshot: Snapshot;
  isTouch: boolean;
  onSkip: () => void;
  onExit: () => void;
}) {
  const { index, total, title, text, objectives, note, phase } = snapshot;
  return (
    <section
      aria-label="Tutorial goals"
      aria-live="polite"
      // Above the touch controls; only its buttons take touches, so the stick works underneath.
      className="pointer-events-none fixed z-40 w-[min(17rem,32vw)] rounded-2xl border border-white/[0.08] bg-black/55 p-2.5 text-white"
      style={{
        top: 'calc(env(safe-area-inset-top) + 0.5rem)',
        // Touch screens keep their fullscreen button down the left edge.
        left: `calc(env(safe-area-inset-left) + ${isTouch ? '3.5rem' : '0.5rem'})`,
      }}
    >
      <p className="text-[10px] uppercase tracking-[0.18em] text-emerald-300">
        Tutorial {index + 1}/{total}
      </p>
      <h2 className="font-display text-sm font-semibold">{title}</h2>
      <p className="mt-0.5 text-[11px] leading-snug text-neutral-300">{text}</p>

      <ul className="mt-1.5 space-y-0.5">
        {objectives.map((o) => {
          const met = o.have >= o.need;
          return (
            <li key={o.key} className={`flex items-center gap-1.5 text-[11px] ${met ? 'text-emerald-300' : 'text-white'}`}>
              <span className={`flex h-3 w-3 shrink-0 items-center justify-center rounded-sm border ${met ? 'border-emerald-300' : 'border-white/40'}`}>
                {met && <Check size={10} strokeWidth={3} />}
              </span>
              {o.label}
              {o.need > 1 && <span className="tabular-nums text-neutral-400">{o.have}/{o.need}</span>}
            </li>
          );
        })}
      </ul>

      {phase === 'done' ? (
        <p className="mt-1.5 text-xs font-semibold text-emerald-300">Nice. Next one coming up.</p>
      ) : (
        note && <p className="mt-1.5 text-[11px] leading-snug text-amber-200">{note}</p>
      )}

      <div className="mt-2 flex items-center gap-1.5">
        <button
          type="button"
          {...keepFromGame}
          onClick={(e) => { e.stopPropagation(); onSkip(); }}
          className={QUIET_BUTTON}
        >
          Skip lesson
        </button>
        <button
          type="button"
          {...keepFromGame}
          onClick={(e) => { e.stopPropagation(); onExit(); }}
          className={QUIET_BUTTON}
        >
          Exit
        </button>
        {!isTouch && <span className="text-[10px] leading-tight text-neutral-400">N skips<br />Esc frees mouse</span>}
      </div>
    </section>
  );
}

function Screen({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div {...keepFromGame} className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-3">
      <div
        role="dialog"
        aria-label={label}
        className="m-auto w-full max-w-sm rounded-3xl border border-white/[0.08] bg-neutral-900/95 p-5 text-center text-white"
      >
        {children}
      </div>
    </div>
  );
}

const CHOICES: { role: Role; name: string; text: string; Icon: typeof Flame }[] = [
  { role: 'wizard', name: 'Wizard', text: 'Throws fireballs from afar', Icon: Flame },
  { role: 'stomper', name: 'Stomper', text: 'Ground slam, hits all around', Icon: Footprints },
];

export function RoleChoice({ onChoose, onExit }: { onChoose: (role: Role) => void; onExit: () => void }) {
  return (
    <Screen label="Final fight">
      <h2 className="font-display text-xl font-semibold">Final fight</h2>
      <p className="mt-1 text-xs text-neutral-400">One opponent, shooting back. Fight as:</p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        {CHOICES.map(({ role, name, text, Icon }) => (
          <button
            key={role}
            type="button"
            onClick={() => onChoose(role)}
            className={`flex items-center gap-2.5 rounded-2xl border border-white/[0.08] bg-black/20 px-3 py-2.5 text-left hover:border-emerald-400/60 hover:bg-emerald-400/10 ${FOCUS_RING}`}
          >
            <Icon aria-hidden className="h-5 w-5 shrink-0 text-emerald-300" />
            <span>
              <span className="block text-sm font-medium">{name}</span>
              <span className="block text-[11px] leading-tight text-neutral-400">{text}</span>
            </span>
          </button>
        ))}
      </div>
      <button type="button" onClick={onExit} className="mt-3 text-xs text-neutral-400 underline-offset-2 hover:underline">
        Exit tutorial
      </button>
    </Screen>
  );
}

export function EndScreen({ onFindMatch, onReplay, onExit }: { onFindMatch: () => void; onReplay: () => void; onExit: () => void }) {
  return (
    <Screen label="Tutorial complete">
      <h2 className="font-display text-xl font-semibold">You&apos;re ready</h2>
      <p className="mt-1 text-xs text-neutral-400">That&apos;s every move. Time for the real arena.</p>
      <div className="mt-4 flex flex-col gap-2">
        <button type="button" onClick={onFindMatch} className={MAIN_BUTTON}>
          <Swords className="h-4 w-4" />
          Find Match
        </button>
        <button type="button" onClick={onReplay} className={`rounded-full border border-white/[0.12] bg-white/[0.03] py-2.5 text-xs text-neutral-200 hover:bg-white/[0.08] ${FOCUS_RING}`}>
          Replay tutorial
        </button>
        <button type="button" onClick={onExit} className="mt-1 text-xs text-neutral-400 underline-offset-2 hover:underline">
          Back to menu
        </button>
      </div>
    </Screen>
  );
}
