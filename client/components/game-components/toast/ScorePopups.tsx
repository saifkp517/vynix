// "+100 Kingslayer" lines under our kill message; each goes after LIFETIME_MS.
import { useEffect, useRef } from "react";

import { ScorePopups as Popups } from "@/components/ui";
import { playStyleSound } from "@/lib/killSounds";
import { SCORE_TEXT, useScorePopups } from "@/lib/scorePopups";
import { POINTS, styleTier } from "../../../../shared/scoring";

const LIFETIME_MS = 1600;

export function ScorePopups() {
  const popups = useScorePopups((s) => s.popups);
  const prune = useScorePopups((s) => s.prune);

  const lastPinged = useRef(0);
  useEffect(() => {
    const latest = popups.findLast((p) => styleTier(p.reason) > 0);
    if (!latest || latest.id <= lastPinged.current) return;
    lastPinged.current = latest.id;
    playStyleSound(POINTS[latest.reason]);
  }, [popups]);

  useEffect(() => {
    if (popups.length === 0) return;
    const t = setTimeout(() => prune(LIFETIME_MS), 200);
    return () => clearTimeout(t);
  }, [popups, prune]);

  return (
    <div className="pointer-events-none fixed top-[calc(28%+3.75rem)] left-1/2 z-40 -translate-x-1/2">
      <Popups
        popups={popups.map((p) => ({
          id: p.id,
          label: SCORE_TEXT[p.reason],
          points: POINTS[p.reason],
          emphasis: p.reason !== "kill" && p.reason !== "assist",
        }))}
      />
    </div>
  );
}
