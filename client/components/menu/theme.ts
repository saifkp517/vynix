// The one look of everything outside a match: dark glass, thin borders, white
// text, and emerald only for the main action, what is selected and who is online.

export const RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/80";

export const PANEL = "rounded-2xl border border-white/10 bg-black/50 backdrop-blur-xl";

/** The bottom action bar. */
export const BAR = `${PANEL} flex w-full flex-wrap items-center gap-2 p-2.5 sm:w-auto sm:flex-nowrap sm:gap-4 sm:p-3`;

/** A screen's one main action. */
export const PRIMARY = `inline-flex min-h-[46px] items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-gradient-to-r from-emerald-400 to-teal-300 px-6 font-display text-base font-semibold text-emerald-950 shadow-[0_0_28px_-6px_rgba(45,212,191,0.6)] transition-[filter,opacity] enabled:hover:brightness-110 disabled:opacity-50 disabled:shadow-none ${RING} focus-visible:ring-offset-2 focus-visible:ring-offset-black`;

export const SECONDARY = `inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-white/15 bg-black/30 px-5 text-sm text-white transition-colors enabled:hover:bg-white/10 disabled:opacity-40 ${RING}`;

/** Row actions inside a panel: Join, Accept, Remove... */
export const SMALL = `inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-white/15 px-3.5 text-xs text-white transition-colors enabled:hover:bg-white/10 disabled:opacity-40 ${RING}`;

export const INPUT =
  "min-h-11 w-full min-w-0 rounded-xl border border-white/15 bg-black/40 px-3.5 text-base text-white placeholder:text-neutral-400 focus:outline-none focus:border-emerald-400/70 focus-visible:ring-2 focus-visible:ring-emerald-400/60 sm:text-sm";
