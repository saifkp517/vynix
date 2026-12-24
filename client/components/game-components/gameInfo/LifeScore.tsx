// Top centre: what this life is worth and the best one of this visit, between
// the two teams' points if there are teams.
import React from 'react';

import { useRoomStore } from '@/hooks/useRoomStore';
import { TeamScore } from './TeamScore';

export const LifeScore: React.FC<{ playerId: string | null }> = ({ playerId }) => {
  const score = useRoomStore((s) => s.players.find((p) => p.playerId === playerId)?.score ?? 0);
  const earlier = useRoomStore((s) => s.players.find((p) => p.playerId === playerId)?.bestLife ?? 0);
  const leading = score > 0 && score >= earlier;
  return (
    <div className="fixed top-2 left-1/2 -translate-x-1/2 z-30 pointer-events-none flex items-center gap-2">
      <TeamScore team="blue" />
      <div className="flex items-baseline gap-2 whitespace-nowrap rounded-full bg-black/50 px-3 py-1 text-xs text-white/60">
        <span>
          This life <span className={`text-sm font-bold tabular-nums ${leading ? 'text-amber-300' : 'text-white'}`}>{score}</span>
        </span>
        <span>
          Best <span className="text-sm font-medium tabular-nums text-white/90">{Math.max(score, earlier)}</span>
        </span>
      </div>
      <TeamScore team="orange" />
    </div>
  );
};
