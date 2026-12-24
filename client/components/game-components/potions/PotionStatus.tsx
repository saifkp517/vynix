// HUD: a line per effect on us, with its colour, name and seconds left, and one
// for the spawn shield.
import React, { useEffect, useState } from 'react';

import { usePlayerStore } from '@/hooks/usePlayerStore';
import { usePotionsStore } from '@/lib/potions';
import { useStatusStore } from '@/lib/status';
import { SPAWN_SHIELD_COLOR, SPAWN_SHIELD_MS } from '../../../../shared/spawnShield';
import { EFFECT_COLOR, EFFECT_LABEL, EFFECT_NAMES } from '../../../../shared/potions';

export const PotionStatus: React.FC = () => {
  const me = usePlayerStore((s) => s.playerId);
  const effects = usePotionsStore((s) => s.effects[me]);
  const shielded = useStatusStore((s) => !!s.shielded[me]);
  // Counts down once a second; a new or ended effect shows at once through the store.
  const [, tick] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(interval);
  }, [effects]);

  const now = Date.now();
  const active = EFFECT_NAMES.filter((e) => (effects?.[e] ?? 0) > now);
  if (!active.length && !shielded) return null;
  return (
    <div className="pointer-events-none fixed left-1/2 top-28 z-40 flex -translate-x-1/2 flex-col items-center gap-1">
      {shielded && (
        <div className="flex items-center gap-2 rounded bg-black/60 px-2 py-0.5 text-xs font-medium text-white">
          <span className="h-2 w-2" style={{ background: SPAWN_SHIELD_COLOR }} />
          Protected until {SPAWN_SHIELD_MS / 1000}s after you move, or until you attack
        </div>
      )}
      {active.map((e) => (
        <div key={e} className="flex items-center gap-2 rounded bg-black/60 px-2 py-0.5 text-xs font-medium text-white">
          <span className="h-2 w-2" style={{ background: EFFECT_COLOR[e] }} />
          {EFFECT_LABEL[e]}
          <span className="tabular-nums">{Math.ceil((effects![e]! - now) / 1000)}s</span>
        </div>
      ))}
    </div>
  );
};
