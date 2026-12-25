// HUD: a line per effect on us with its seconds left, and one for the spawn shield.
import React, { useEffect, useState } from 'react';

import { EffectStatus, Notice } from '@/components/ui';
import { usePlayerStore } from '@/hooks/usePlayerStore';
import { usePotionsStore } from '@/lib/potions';
import { useStatusStore } from '@/lib/status';
import { SPAWN_SHIELD_MS } from '../../../../shared/spawnShield';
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
  return (
    <>
      {shielded && <Notice>Protected until {SPAWN_SHIELD_MS / 1000}s after you move, or until you attack</Notice>}
      {active.map((e) => (
        <EffectStatus key={e} name={EFFECT_LABEL[e]} secondsLeft={(effects![e]! - now) / 1000} color={EFFECT_COLOR[e]} />
      ))}
    </>
  );
};
