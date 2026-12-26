"use client";

// The frame every menu screen sits in: the backdrop and the header stay put,
// and the middle and the bottom action bar change from screen to screen.

import { useEffect, useRef, type ReactNode } from "react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";

/** Keeps every screen's edges where the header's are. */
export const EDGES = "pr-[max(0.75rem,env(safe-area-inset-right))] pl-[max(0.75rem,env(safe-area-inset-left))] sm:pr-[max(2.25rem,env(safe-area-inset-right))] sm:pl-[max(2.25rem,env(safe-area-inset-left))] sm:short:pr-[max(1rem,env(safe-area-inset-right))] sm:short:pl-[max(1rem,env(safe-area-inset-left))]";
export const FOOT = "pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-[max(2.25rem,env(safe-area-inset-bottom))] sm:short:pb-[max(0.75rem,env(safe-area-inset-bottom))]";
/** Buttons and what they act on, in one column: left of the ball, or across an upright phone. */
export const COLUMN = "mx-auto w-full max-w-md landscape:mx-0 landscape:max-w-sm short:landscape:max-w-xs";

export function Backdrop({ lit = false, dim = true, children }: {
  /** The light around the ball flares up. */
  lit?: boolean;
  /** Darker, for the panels over it. */
  dim?: boolean;
  /** What stands in the clearing. */
  children?: ReactNode;
}) {
  return (
    <div className="absolute inset-0 overflow-hidden bg-moon-night">
      <div className="scene">
        <div aria-hidden className="scene-wide absolute inset-0 bg-cover" style={{ backgroundImage: "url('/images/arena-night.webp')" }} />
        <div aria-hidden className="scene-tall absolute inset-0 bg-cover" style={{ backgroundImage: "url('/images/arena-night-tall.webp')" }} />
        {children && (
          <>
            <div aria-hidden className="scene-light" data-lit={lit} />
            <div aria-hidden className="scene-shadow" />
            {children}
          </>
        )}
      </div>
      <div aria-hidden className={`pointer-events-none absolute inset-0 bg-moon-night transition-opacity duration-300 ${dim ? "opacity-45" : "opacity-0"}`} />
    </div>
  );
}

export function Logo({ onClick }: { onClick?: () => void }) {
  const name = (
    <>
      Zentra<span className="text-moon-ember">.io</span>
    </>
  );
  return (
    <h1 className="font-game text-[2.125rem] leading-none text-moon-white moon-shadow max-[359px]:text-[1.75rem] sm:text-6xl lg:text-7xl short:text-3xl sm:short:text-3xl">
      {onClick ? (
        <button type="button" onClick={onClick} className={"cursor-pointer rounded-moon moon-focus short:min-h-11"}>
          {name}
        </button>
      ) : (
        name
      )}
    </h1>
  );
}

export function Frame({
  screenKey,
  header,
  lit,
  standing,
  children,
}: {
  /** Which screen `children` is; changing it animates the new one in. */
  screenKey: string;
  header: ReactNode;
  /** See `Backdrop`. */
  lit?: boolean;
  /** What stands in the clearing. */
  standing?: ReactNode;
  /** A `Screen`. */
  children: ReactNode;
}) {
  const screen = useRef<HTMLDivElement>(null);

  // Keyboard and screen-reader users follow along: into the new screen, and
  // back on the home screen to whatever led away from it.
  const previous = useRef(screenKey);
  useEffect(() => {
    const from = previous.current;
    if (from === screenKey) return;
    previous.current = screenKey;
    const opener = screenKey === "home"
      ? [...document.querySelectorAll<HTMLElement>(`[data-opens="${from}"]`)].pop()
      : undefined;
    // A screen may have focused its first field already.
    if (!opener && screen.current?.contains(document.activeElement)) return;
    (opener ?? screen.current)?.focus({ preventScroll: true });
  }, [screenKey]);

  return (
    <MotionConfig reducedMotion="user">
      <div className="fixed inset-0 flex flex-col overflow-hidden font-sans text-moon-white [color-scheme:dark]">
        <Backdrop lit={lit} dim={screenKey !== "home"}>{standing}</Backdrop>
        {/* Narrow: logo and menu, who you are underneath. Sideways: all in one row. */}
        <header className="pointer-events-none relative z-20 grid *:pointer-events-auto grid-cols-[auto_1fr] grid-rows-[auto_auto] items-start gap-x-2 gap-y-0.5 sm:short:grid-cols-[auto_auto_1fr] sm:short:grid-rows-1 sm:short:items-center sm:short:gap-x-3 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:pl-[max(2.25rem,env(safe-area-inset-left))] sm:pr-[max(2.25rem,env(safe-area-inset-right))] sm:pt-[max(2.25rem,env(safe-area-inset-top))] sm:short:pl-[max(1rem,env(safe-area-inset-left))] sm:short:pr-[max(1rem,env(safe-area-inset-right))] sm:short:pt-[max(0.5rem,env(safe-area-inset-top))]">
          {header}
        </header>
        {/* Home leaves the ball behind it within reach. */}
        <main className={`relative z-10 min-h-0 flex-1 ${screenKey === "home" ? "pointer-events-none" : ""}`}>
          <AnimatePresence initial={false}>
            <motion.div
              key={screenKey}
              ref={screen}
              tabIndex={-1}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              // Out before the next comes in: both stand in the same place.
              exit={{ opacity: 0, pointerEvents: "none", transition: { duration: 0.07 } }}
              transition={{ duration: 0.2, ease: "easeOut", delay: 0.07 }}
              className="absolute inset-0 flex flex-col outline-none"
            >
              {children}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </MotionConfig>
  );
}

/**
 * A screen's two halves: its content, and the action bar right under it. Both start at
 * the left edge like the home screen's buttons, so the main button never moves far.
 */
export function Screen({
  title,
  notice,
  bar,
  children,
}: {
  /** Read out, not shown: the panels carry their own headings. */
  title: string;
  /** A line just above the bar: errors and hints. */
  notice?: ReactNode;
  bar: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex min-h-0 flex-1 flex-col">
      <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain py-2 moon-scroll sm:py-3 sm:short:py-1.5 ${EDGES}`}>
        {/* min-h-full + mt-auto: rests on the bar when it fits, scrolls from the top when not. */}
        <div className="flex min-h-full flex-col *:mx-auto *:mt-auto *:mb-0 landscape:*:mx-0">{children}</div>
      </div>
      <div className={`${EDGES} ${FOOT}`}>
        <div className={`flex flex-col gap-2.5 short:gap-2 ${COLUMN}`}>
          {notice}
          <div className="flex flex-wrap items-center gap-2.5 short:gap-2">{bar}</div>
        </div>
      </div>
    </section>
  );
}
