import { useEffect, useRef } from "react";
import { useScorePopups } from "@/lib/scorePopups";
import { beep } from "./KillFeed";
import { POINTS, SCORE_LABELS, styleTier, type ScoreReason } from "../../../../shared/scoring";
import { LEVEL_FIREBALL_COLOR } from "../../../../shared/levels";

const LIFETIME_MS = 1600;

/** A bell after the kill sound, higher the more points the kill's style earned. */
function ping(points: number) {
  beep(780 + points * 6.4, 0.35, 0.3, "sine");
}

const COLOR: Record<ScoreReason, string> = {
  kill: "#ffffff",
  assist: "#a7f3d0",
  kingslayer: "#facc15",
  level3: LEVEL_FIREBALL_COLOR[3],
  closeCombatant: "#6ee7b7",
  marksman: "#7dd3fc",
  sharpshooter: "#c4b5fd",
  sniper: "#f0abfc",
  groundPounder: "#6ee7b7",
  skyDrop: "#7dd3fc",
  meteor: "#fdba74",
  earthshatter: "#fca5a5",
};

/** Stacked "+100 KINGSLAYER" lines under the kill toast; each fades after ~1.5s. How the kill was made is the big one. */
export function ScorePopups() {
  const popups = useScorePopups((s) => s.popups);
  const prune = useScorePopups((s) => s.prune);

  const lastPinged = useRef(0);
  useEffect(() => {
    const latest = popups.findLast((p) => styleTier(p.reason) > 0);
    if (!latest || latest.id <= lastPinged.current) return;
    lastPinged.current = latest.id;
    ping(POINTS[latest.reason]);
  }, [popups]);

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
          className={`${styleTier(p.reason) > 0 ? "text-lg sm:text-2xl font-black" : "text-xs sm:text-sm font-bold"} animate-out fade-out-0 fill-mode-forwards tracking-wider whitespace-nowrap [text-shadow:0_1px_3px_rgba(0,0,0,0.8)]`}
          style={{ color: COLOR[p.reason], animationDelay: `${LIFETIME_MS - 400}ms`, animationDuration: "400ms" }}
        >
          +{POINTS[p.reason]} {styleTier(p.reason) > 0 && "points, "}
          {SCORE_LABELS[p.reason]}
        </div>
      ))}
    </div>
  );
}
