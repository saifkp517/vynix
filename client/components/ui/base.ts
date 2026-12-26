// Shared by the Moonlight components; not part of the public API.
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Later classes win, so a caller's `className` can position or resize a component. */
export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

/** Every icon: thin, and the same stroke width at any size. */
export const LINE = { strokeWidth: 1.5, absoluteStrokeWidth: true, "aria-hidden": true } as const;

/** Heavier, for icons beside the game typeface. */
export const BOLD = { ...LINE, strokeWidth: 2.25 } as const;

export const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
