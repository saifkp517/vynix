// Bottom centre: our health, mana and abilities.
import { useEffect, useRef, useState } from 'react';

import { AbilityIndicator, StatBar } from '@/components/ui';
import { useGameInfoStore } from '@/hooks/useGameInfoStore';
import { useIsTouch } from '@/hooks/useIsTouch';
import { useNoManaPulse } from '@/hooks/useNoManaPulse';
import { useManaStore } from '@/lib/mana';
import { slamCooldownRemaining } from '@/lib/stomps';
import { MANA_MAX } from '../../../../shared/mana';

/** Ten times a second is smooth enough: the bar glides between values. */
const COOLDOWN_MS = 100;

function Slam() {
  const shieldUp = useGameInfoStore((s) => s.shieldUp);
  const [cooldown, setCooldown] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => setCooldown(slamCooldownRemaining()), COOLDOWN_MS);
    return () => clearInterval(interval);
  }, []);
  return <AbilityIndicator name="Slam" icon="slam" hint="E" cooldown={cooldown} unavailable={shieldUp} />;
}

export function PlayerStatus() {
  const isTouch = useIsTouch();
  const health = useGameInfoStore((s) => s.health);
  const shieldUp = useGameInfoStore((s) => s.shieldUp);
  const mana = useManaStore((s) => Math.floor(s.mana));
  const manaRef = useRef<HTMLDivElement>(null);
  useNoManaPulse(manaRef, 'shake');

  return (
    <div className={`pointer-events-none fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-1/2 z-30 flex -translate-x-1/2 flex-col gap-2 ${isTouch ? 'w-40' : 'w-66'}`}>
      <StatBar label="Health" value={health} max={100} stacked />
      <div ref={manaRef}>
        <StatBar label="Mana" value={mana} max={MANA_MAX} tone="mana" />
      </div>
      {/* Touch screens show both on their buttons. */}
      {!isTouch && (
        <div className="-mx-2 flex gap-1">
          <Slam />
          <AbilityIndicator name="Shield" icon="shield" hint="Right mouse" active={shieldUp} />
        </div>
      )}
    </div>
  );
}
