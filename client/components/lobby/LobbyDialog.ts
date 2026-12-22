// Button and input styles of the /stats admin pages and the replay viewer. The
// menu has its own look: components/menu/theme.ts.

export const RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70";
export const INPUT =
  "w-full rounded-xl border border-white/[0.12] bg-black/30 px-4 py-2.5 text-base sm:text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-emerald-400/60 focus-visible:ring-2 focus-visible:ring-emerald-400/60";
export const PRIMARY = `flex items-center justify-center gap-2 rounded-full bg-gradient-to-r from-emerald-400 to-teal-300 font-display text-sm font-semibold text-emerald-950 disabled:opacity-60 ${RING}`;
export const SMALL = `shrink-0 rounded-full border border-white/[0.12] px-3 py-1.5 text-xs text-neutral-200 transition-colors enabled:hover:border-emerald-400/40 enabled:hover:text-emerald-300 disabled:opacity-50 ${RING}`;
