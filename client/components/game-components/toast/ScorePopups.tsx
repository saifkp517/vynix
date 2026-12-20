import { useEffect } from "react";
import { useScorePopups } from "@/lib/scorePopups";
import { POINTS, SCORE_LABELS, type ScoreReason } from "../../../../shared/scoring";
import { LEVEL_FIREBALL_COLOR } from "../../../../shared/levels";

const LIFETIME_MS = 1600;

const COLOR: Record<ScoreReason, string> = {
  kill: "#ffffff",
  assist: "#a7f3d0",
  kingslayer: "#facc15",
  level3: LEVEL_FIREBALL_COLOR[3],
  longshot: "#7dd3fc",
};

/** Stacked "+100 KINGSLAYER" lines under the kill toast; each fades after ~1.5s. */
export function ScorePopups() {
  const popups = useScorePopups((s) => s.popups);
  const prune = useScorePopups((s) => s.prune);

  useEffect(() => {
    if (popups.length === 0) return;
    const t = setTimeout(() => prune(LIFETIME_MS), 200);
    return () => clearTimeout(t);
  }, [popups, prune]);

  return (
    <div className="fixed top-[38%] left-1/2 -translate-x-1/2 z-40 flex flex-col items-center gap-0.5 pointer-events-none">
      {popups.map((p) => (
        <div
          key={p.id}
          className="animate-out fade-out-0 fill-mode-forwards text-xs sm:text-sm font-bold tracking-wider whitespace-nowrap [text-shadow:0_1px_3px_rgba(0,0,0,0.8)]"
          style={{ color: COLOR[p.reason], animationDelay: `${LIFETIME_MS - 400}ms`, animationDuration: "400ms" }}
        >
          +{POINTS[p.reason]} {SCORE_LABELS[p.reason]}
        </div>
      ))}
    </div>
  );
}
