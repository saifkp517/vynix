import { cn } from "./base";

/** The orb beside the ball, cut into its four facets. Decoration: size it with `className`. */
export function Orb({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 44 44" className={cn("size-4 shrink-0", className)}>
      <path d="M14 3h16l11 11-19 8z" fill="#ffdc8a" />
      <path d="M14 3 3 14v16l19-8z" fill="#ffcb5c" />
      <path d="M41 14v16L30 41l-8-19z" fill="#ffb930" />
      <path d="M3 30l11 11h16l-8-19z" fill="#f29417" />
    </svg>
  );
}
