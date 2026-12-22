"use client";

// The frame every menu screen sits in: the backdrop and the header stay put,
// and the middle and the bottom action bar change from screen to screen.

import { useEffect, useRef, type ReactNode } from "react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { BAR, RING } from "./theme";

export function Backdrop() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {/* Zoomed enough to leave the corners of the shot, which was taken with the HUD up, off screen. */}
      <div className="absolute inset-0 scale-[1.18] bg-cover bg-center" style={{ backgroundImage: "url('/images/background.png')" }} />
      <div className="absolute inset-0 bg-[#020a05]/35 backdrop-blur-[2px]" />
      <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-black/35 to-black/80" />
    </div>
  );
}

export function Logo({ onClick }: { onClick?: () => void }) {
  const name = (
    <>
      Zentra<span className="bg-gradient-to-r from-emerald-400 to-teal-300 bg-clip-text text-transparent">.io</span>
    </>
  );
  return (
    <h1 className="font-display text-3xl font-medium leading-none tracking-[-0.04em] text-white short:text-2xl sm:text-5xl sm:short:text-2xl">
      {onClick ? (
        <button type="button" onClick={onClick} className={`rounded-md short:min-h-11 ${RING}`}>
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
  children,
}: {
  /** Which screen `children` is; changing it animates the new one in. */
  screenKey: string;
  header: ReactNode;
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
      <div className="fixed inset-0 flex flex-col overflow-hidden font-sans text-white [color-scheme:dark]">
        <Backdrop />
        {/* Narrow: logo and menu, who you are underneath. Sideways: all in one row. */}
        <header className="relative z-20 grid grid-cols-[auto_1fr] grid-rows-[auto_auto] items-start gap-x-2 gap-y-0.5 sm:short:grid-cols-[auto_auto_1fr] sm:short:grid-rows-1 sm:short:items-center sm:short:gap-x-3 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:pl-[max(2.25rem,env(safe-area-inset-left))] sm:pr-[max(2.25rem,env(safe-area-inset-right))] sm:pt-[max(2.25rem,env(safe-area-inset-top))] sm:short:pl-[max(1rem,env(safe-area-inset-left))] sm:short:pr-[max(1rem,env(safe-area-inset-right))] sm:short:pt-[max(0.5rem,env(safe-area-inset-top))]">
          {header}
        </header>
        <main className="relative z-10 min-h-0 flex-1">
          <AnimatePresence initial={false}>
            <motion.div
              key={screenKey}
              ref={screen}
              tabIndex={-1}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10, pointerEvents: "none" }}
              transition={{ duration: 0.2, ease: "easeOut" }}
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

/** A screen's two halves: its content, and the action bar under it. */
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
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2 sm:px-9 sm:short:px-4 sm:short:py-1.5">
        {/* min-h-full + m-auto: centred when it fits, scrolls from the top when not. */}
        <div className="flex h-full min-h-fit flex-col">{children}</div>
      </div>
      <div className="flex flex-col items-center gap-2 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-[max(1.875rem,env(safe-area-inset-bottom))] sm:short:pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {notice}
        <div className={BAR}>{bar}</div>
      </div>
    </section>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="rounded-lg bg-black/70 px-3 py-1.5 text-center text-xs text-red-300">
      {children}
    </p>
  );
}
