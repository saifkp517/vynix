// Above a team's players in the scoreboard and the final standings.
import React from 'react';

import { TEAM_COLOR, TEAM_NAME, type Team } from '../../../../shared/teams';

export const TeamHeading: React.FC<{ team: Team; mine: boolean; points: number }> = ({ team, mine, points }) => (
  <div className="flex items-baseline justify-between px-2 pt-3 pb-1 text-sm font-semibold" style={{ color: TEAM_COLOR[team] }}>
    <span>
      {TEAM_NAME[team]}
      {mine && <span className="ml-2 text-xs font-normal text-neutral-300">Your team</span>}
    </span>
    <span className="tabular-nums">{points}</span>
  </div>
);
