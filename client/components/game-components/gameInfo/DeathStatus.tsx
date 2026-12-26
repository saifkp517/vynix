// While we are dead: who did it, when we are back, and what the life was worth.
import { useEffect, useState } from 'react';

import { DeathNotice, Notice } from '@/components/ui';
import { useGameInfoStore, type LifeResult } from '@/hooks/useGameInfoStore';

function resultOf({ score, best, record }: LifeResult) {
  if (record) return <span className="font-medium text-moon-ember">New all-time best!</span>;
  if (score > 0 && score >= best) return <span className="font-medium text-moon-ember">Your best this visit</span>;
  return <>Best {best}</>;
}

export function DeathStatus() {
  const dead = useGameInfoStore((s) => s.dead);
  const respawnAt = useGameInfoStore((s) => s.respawnAt);
  const killerName = useGameInfoStore((s) => s.killerName);
  const lastLife = useGameInfoStore((s) => s.lastLife);

  const [, tick] = useState(0);
  useEffect(() => {
    if (respawnAt === null) return;
    const interval = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(interval);
  }, [respawnAt]);

  if (!dead) return null;
  return (
    <div className="flex flex-col items-center gap-1.5">
      <DeathNotice killer={killerName ?? undefined} respawnInSeconds={respawnAt === null ? undefined : (respawnAt - Date.now()) / 1000} />
      {lastLife && (
        <p className="font-sans text-sm text-moon-white tabular-nums moon-shadow">
          This life {lastLife.score} · {resultOf(lastLife)}
        </p>
      )}
      {lastLife?.wouldPlace && (
        <Notice>Good for place {lastLife.wouldPlace} on today’s leaderboard. Log in to appear on it.</Notice>
      )}
    </div>
  );
}
