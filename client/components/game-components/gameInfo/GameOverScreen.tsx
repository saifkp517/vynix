// Final standings, shown when the match ends and until the player exits. The
// socket is already disconnected by then, so the scores can't change underneath.
import React, { useEffect, useRef } from 'react';

import { useRoomStore } from '@/hooks/useRoomStore';
import { standings } from './sortByScore';
import { TeamHeading } from './TeamHeading';
import { useMyTeam } from '@/lib/teams';
import { leadingTeam } from '../../../../shared/teams';
import { Logo } from '@/components/menu/Frame';
import { BAR, PANEL, PRIMARY } from '@/components/menu/theme';

interface GameOverScreenProps {
  currentUserId: string | null;
  onExit: () => void;
}

const COLUMNS = 'grid grid-cols-[1.25rem_minmax(0,1fr)_3rem_2.25rem_3.25rem_3.25rem] items-center gap-1 px-2 sm:grid-cols-[2rem_minmax(0,1fr)_4rem_3rem_3.25rem_3.25rem] sm:gap-2 sm:px-3';

const GameOverScreen: React.FC<GameOverScreenProps> = ({ currentUserId, onExit }) => {
  const players = useRoomStore((s) => s.players);
  const teamScores = useRoomStore((s) => s.teamScores);
  const myTeam = useMyTeam();
  const groups = standings(players, myTeam);
  const place = groups[0].players.findIndex((p) => p.playerId === currentUserId) + 1;

  const winner = teamScores && leadingTeam(teamScores);
  const title = !myTeam || !teamScores ? 'Game Over' : !winner ? 'Draw' : winner === myTeam ? 'Your team won' : 'Your team lost';

  // Focus the panel, not the button: a player still holding Space to jump would
  // otherwise exit before seeing the scores.
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => panelRef.current?.focus(), []);

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="game-over-title"
      className="fixed inset-0 z-50 flex flex-col items-center gap-3 bg-black/65 px-[max(0.75rem,env(safe-area-inset-left))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] font-sans text-white outline-none backdrop-blur-sm [color-scheme:dark] short:gap-2 short:pb-2 short:pt-2 sm:pt-[max(2.25rem,env(safe-area-inset-top))] sm:short:pt-2"
    >
      <div className="self-start sm:pl-6 short:absolute short:left-4 short:top-3">
        <Logo />
      </div>
      <div className="flex min-h-0 w-full flex-1 items-center justify-center">
        <div className={`${PANEL} flex max-h-full w-full max-w-lg flex-col p-4 sm:p-6 short:p-3`}>
          <h2 id="game-over-title" className="text-center font-display text-3xl font-medium short:text-xl">{title}</h2>
          {place > 0 && (
            <p className="mt-1 text-center text-sm text-neutral-300 short:mt-0 short:text-xs">
              You finished {place} of {groups[0].players.length}{myTeam && ' on your team'}
            </p>
          )}

          <div className={`${COLUMNS} mt-5 pb-2 text-[11px] text-neutral-400 short:mt-2 short:pb-1 sm:text-xs`}>
            <span>#</span>
            <span>Player</span>
            <span className="text-right">Score</span>
            <span className="text-right">Kills</span>
            <span className="text-right">Assists</span>
            <span className="text-right">Deaths</span>
          </div>
          <ol tabIndex={0} aria-label="Final standings" className="min-h-0 space-y-1 overflow-y-auto rounded-lg focus-visible:outline-2 focus-visible:outline-emerald-400">
            {groups.map(({ team, players: ranked }) => (
              <React.Fragment key={team ?? 'all'}>
              {team && <li><TeamHeading team={team} mine={team === myTeam} points={teamScores?.[team] ?? 0} /></li>}
              {ranked.map((player, index) => {
                const isYou = player.playerId === currentUserId;
                return (
                  <li
                    key={player.playerId}
                    className={`${COLUMNS} rounded-lg border py-2 text-sm tabular-nums short:py-1 ${isYou ? 'border-emerald-400/60 bg-emerald-400/10 text-white' : 'border-transparent bg-white/[0.05] text-neutral-200'}`}
                  >
                    <span className="text-neutral-400">{index + 1}</span>
                    <span className="truncate font-medium">
                      {player.username}
                      {isYou && <span className="ml-2 text-xs font-normal text-emerald-300">You</span>}
                    </span>
                    <span className="text-right font-semibold">{player.score ?? 0}</span>
                    <span className="text-right">{player.kills}</span>
                    <span className="text-right">{player.assists ?? 0}</span>
                    <span className="text-right">{player.deaths}</span>
                  </li>
                );
              })}
              </React.Fragment>
            ))}
          </ol>
        </div>
      </div>
      <div className={BAR}>
        <button type="button" onClick={onExit} className={`${PRIMARY} flex-1 cursor-pointer sm:w-72 sm:flex-none`}>
          Exit
        </button>
      </div>
    </div>
  );
};

export default GameOverScreen;
