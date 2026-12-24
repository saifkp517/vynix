// One team's points, on either side of our own (LifeScore). Ours is ringed and says so.
import React from 'react';

import { useRoomStore } from '@/hooks/useRoomStore';
import { useMyTeam } from '@/lib/teams';
import { TEAM_COLOR, TEAM_NAME, type Team } from '../../../../shared/teams';

export const TeamScore: React.FC<{ team: Team }> = ({ team }) => {
  const scores = useRoomStore((s) => s.teamScores);
  const mine = useMyTeam() === team;
  if (!scores) return null;
  return (
    <div
      aria-label={`${TEAM_NAME[team]}${mine ? ' (your team)' : ''}: ${scores[team]} points`}
      className="flex min-w-14 flex-col items-center rounded-lg border-2 bg-black/60 px-2 py-0.5 leading-tight"
      style={{ borderColor: mine ? TEAM_COLOR[team] : 'transparent', color: TEAM_COLOR[team] }}
    >
      <span className="text-base font-bold tabular-nums">{scores[team]}</span>
      <span className="text-[10px] font-medium">{mine ? 'You' : TEAM_NAME[team]}</span>
    </div>
  );
};
