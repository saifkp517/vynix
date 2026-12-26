// Top centre: what this life is worth and the best one of this visit, between
// the two teams' points if there are teams.
import React from 'react';

import { TeamScore } from '@/components/ui';
import { useRoomStore } from '@/hooks/useRoomStore';
import { useMyTeam } from '@/lib/teams';
import { TEAM_COLOR, TEAM_NAME, type Team } from '../../../../shared/teams';

export const LifeScore: React.FC<{ playerId: string | null }> = ({ playerId }) => {
  const score = useRoomStore((s) => s.players.find((p) => p.playerId === playerId)?.score ?? 0);
  const earlier = useRoomStore((s) => s.players.find((p) => p.playerId === playerId)?.bestLife ?? 0);
  const teamScores = useRoomStore((s) => s.teamScores);
  const myTeam = useMyTeam();
  const leading = score > 0 && score >= earlier;

  const side = (team: Team) =>
    teamScores && <TeamScore name={TEAM_NAME[team]} score={teamScores[team]} color={TEAM_COLOR[team]} isYours={team === myTeam} />;

  return (
    <div className="flex items-start gap-4 font-game [word-spacing:0.1em] whitespace-nowrap">
      {side('blue')}
      <div className="flex flex-col items-center tabular-nums moon-shadow">
        <span className={`font-game text-4xl leading-8 ${leading ? 'text-moon-ember' : 'text-moon-white'}`}>
          <span className="sr-only">This life </span>
          {score}
        </span>
        <span className="text-[13px] leading-tight text-moon-haze">Best {Math.max(score, earlier)}</span>
      </div>
      {side('orange')}
    </div>
  );
};
