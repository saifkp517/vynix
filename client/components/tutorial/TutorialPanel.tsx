// The tutorial's screens over the game: the goal panel and the last screen. Laid out for a phone held sideways too,
// clear of the crosshair and the touch buttons.
import React from 'react';
import { Check } from 'lucide-react';

import { Button } from '@/components/ui';
import type { Snapshot } from '@/lib/tutorial/runner';

// A click here must not reach the game: it would fire, or take the mouse back.
const keepFromGame = {
  onMouseDown: (e: React.MouseEvent) => e.stopPropagation(),
  onClick: (e: React.MouseEvent) => e.stopPropagation(),
  onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
};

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
      className="pointer-events-none fixed z-40 w-[min(20rem,36vw)] rounded-moon border border-moon-line bg-moon-night/80 p-4 font-sans text-[13px] leading-snug text-moon-white short:p-2.5 short:text-xs"
      style={{
        top: 'calc(env(safe-area-inset-top) + 0.5rem)',
        // Touch screens keep their fullscreen button down the left edge.
        left: `calc(env(safe-area-inset-left) + ${isTouch ? '3.5rem' : '0.5rem'})`,
      }}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-game text-xl leading-tight short:text-base">{title}</h2>
        <p className="shrink-0 text-xs tabular-nums text-moon-mute">
          <span className="sr-only">Lesson </span>{index + 1} of {total}
        </p>
      </div>
      <p className="mt-1 text-moon-haze">{text}</p>

      <ul className="mt-3 space-y-1.5 short:mt-1.5 short:space-y-0.5">
        {objectives.map((o) => {
          const met = o.have >= o.need;
          return (
            <li key={o.key} className={`flex items-center gap-2 ${met ? 'text-moon-mute' : ''}`}>
              <span className={`flex size-4 shrink-0 items-center justify-center rounded-[3px] border ${met ? 'border-moon-ember bg-moon-ember text-moon-night' : 'border-moon-slate'}`}>
                {met && <Check aria-hidden size={12} strokeWidth={3} />}
              </span>
              {o.label}
              {met && <span className="sr-only">, done</span>}
              {o.need > 1 && <span className="tabular-nums text-moon-mute">{o.have}/{o.need}</span>}
            </li>
          );
        })}
      </ul>

      {phase === 'done' ? (
        <p className="mt-3 font-medium text-moon-ember short:mt-1.5">Nice. Next one coming up.</p>
      ) : (
        note && <p className="mt-3 text-moon-ember short:mt-1.5">{note}</p>
      )}

      <div className="mt-3 flex items-center gap-2 short:mt-2">
        <Button size="sm" variant="secondary" {...keepFromGame} onClick={(e) => { e.stopPropagation(); onSkip(); }} className="pointer-events-auto">
          Skip lesson
        </Button>
        <Button size="sm" variant="secondary" {...keepFromGame} onClick={(e) => { e.stopPropagation(); onExit(); }} className="pointer-events-auto">
          Exit
        </Button>
        {!isTouch && <span className="ml-1 text-xs text-moon-mute">N skips<br />Esc frees mouse</span>}
      </div>
    </section>
  );
}

export function EndScreen({ onFindMatch, onReplay, onExit }: { onFindMatch: () => void; onReplay: () => void; onExit: () => void }) {
  return (
    <div {...keepFromGame} className="fixed inset-0 z-50 flex overflow-y-auto bg-moon-night/70 p-3 font-sans">
      <div
        role="dialog"
        aria-label="Tutorial complete"
        className="m-auto w-full max-w-sm rounded-moon border border-moon-line bg-moon-raised/95 p-5 text-moon-white"
      >
        <h2 className="font-game text-3xl leading-tight">You&apos;re ready</h2>
        <p className="mt-1 text-sm text-moon-haze">That&apos;s every move. Time for the real arena.</p>
        <Button size="lg" onClick={onFindMatch} className="mt-5 w-full">Find match</Button>
        <div className="mt-2.5 flex gap-2.5">
          <Button variant="secondary" onClick={onReplay} className="flex-1">Replay tutorial</Button>
          <Button variant="secondary" onClick={onExit} className="flex-1">Back to menu</Button>
        </div>
      </div>
    </div>
  );
}
