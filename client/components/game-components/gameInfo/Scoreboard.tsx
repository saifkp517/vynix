// The kill feed and the standings. Both read useRoomStore, which useArenaSocket fills.
import React, { useEffect } from 'react';
import { Users } from 'lucide-react';

import { IconButton, KillFeed, Scoreboard as Table, ScoreboardPanel, type ScoreboardPlayer } from '@/components/ui';
import { useIsTouch } from '@/hooks/useIsTouch';
import { useRoomStore } from '@/hooks/useRoomStore';
import { useLevelsStore } from '@/lib/levels';
import { killMethod, SCORE_TEXT } from '@/lib/scorePopups';
import { useStatusStore } from '@/lib/status';
import { useMyTeam } from '@/lib/teams';
import { otherTeam, TEAM_COLOR, TEAM_NAME } from '../../../../shared/teams';
import { sortByScore } from './sortByScore';

const FEED_MS = 10_000;

interface ScoreboardProps {
  currentUserId: string | null;
  isVisible: boolean;
  onToggle: () => void;
  onClose: () => void;
}

function Feed({ currentUserId }: { currentUserId: string | null }) {
  const isTouch = useIsTouch();
  const kills = useRoomStore((s) => s.killFeed);

  useEffect(() => {
    const interval = setInterval(() => useRoomStore.getState().pruneKillFeed(FEED_MS), 1000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div
      className="pointer-events-none fixed z-30 w-56"
      // Under the ping and settings row; on touch screens beside the radar, clear of the buttons below it.
      style={isTouch
        ? { top: 'calc(env(safe-area-inset-top) + 3.5rem)', right: 'calc(env(safe-area-inset-right) + 7.25rem)', width: '9.5rem' }
        : { top: '4rem', right: '0.75rem' }}
    >
      <KillFeed
        maxRows={isTouch ? 2 : 6}
        // Little room here: smaller, so that names stay readable.
        className={isTouch ? 'px-2 text-xs [&_.grid]:gap-1.5 [&_p]:text-[11px]' : undefined}
        entries={kills.map((k) => ({
          id: k.id,
          killer: k.killerName,
          victim: k.victimName,
          method: killMethod(k.bonuses),
          assisters: k.assisterNames,
          bonuses: k.bonuses?.map((b) => SCORE_TEXT[b]),
          killerIsYou: k.killerId === currentUserId,
          victimIsYou: k.victimId === currentUserId,
        }))}
      />
    </div>
  );
}

function Standings({ currentUserId, onClose }: { currentUserId: string | null; onClose: () => void }) {
  const players = useRoomStore((s) => s.players);
  const teamScores = useRoomStore((s) => s.teamScores);
  const levels = useLevelsStore((s) => s.levels);
  const kingId = useStatusStore((s) => s.kingId);
  const myTeam = useMyTeam();

  const rows = sortByScore(players).map((p): ScoreboardPlayer => ({
    id: p.playerId,
    name: p.username,
    score: p.score ?? 0,
    level: levels[p.playerId],
    kills: p.kills,
    assists: p.assists ?? 0,
    deaths: p.deaths,
    isDead: p.isDead,
    isYou: p.playerId === currentUserId,
    isKing: p.playerId === kingId,
    teamId: p.team,
  }));
  // Ours first.
  const teams = myTeam && [myTeam, otherTeam(myTeam)].map((team) => ({
    id: team, name: TEAM_NAME[team], color: TEAM_COLOR[team], score: teamScores?.[team] ?? 0, isYours: team === myTeam,
  }));

  return (
    <div
      className="fixed inset-y-3 left-[max(0.75rem,env(safe-area-inset-left))] z-41 flex w-[min(26rem,calc(100vw-1.5rem))] items-start"
      // A press here must not reach usePlayerInput on the window, which would fire.
      onMouseDown={(e) => e.stopPropagation()}
    >
      <ScoreboardPanel count={players.length} onClose={onClose}>
        <Table players={rows} teams={teams} />
      </ScoreboardPanel>
    </div>
  );
}

const Scoreboard: React.FC<ScoreboardProps> = ({ currentUserId, isVisible, onToggle, onClose }) => (
  <>
    {/* Above TouchControls (z-32), whose joystick area would take the taps. */}
    {!isVisible && (
      <div className="fixed top-1/2 left-[max(0.5rem,env(safe-area-inset-left))] z-[33] -translate-y-1/2" onMouseDown={(e) => e.stopPropagation()}>
        <IconButton label="Scoreboard" icon={Users} onClick={onToggle} />
      </div>
    )}
    <Feed currentUserId={currentUserId} />
    {isVisible && <Standings currentUserId={currentUserId} onClose={onClose} />}
  </>
);

export default Scoreboard;
