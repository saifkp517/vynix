// Final standings, shown when the match ends and until the player exits. The
// socket is already disconnected by then, so the scores can't change underneath.
import React, { useEffect, useRef } from 'react';

import { useRoomStore } from '@/hooks/useRoomStore';
import { sortByScore } from './sortByScore';

interface GameOverScreenProps {
  currentUserId: string | null;
  onExit: () => void;
}

const COLUMNS = 'grid grid-cols-[2rem_1fr_4rem_3rem_3rem_3rem] items-center gap-2 px-3';

const GameOverScreen: React.FC<GameOverScreenProps> = ({ currentUserId, onExit }) => {
  const players = sortByScore(useRoomStore((s) => s.players));
  const place = players.findIndex((p) => p.socketId === currentUserId) + 1;

  // Focus the panel, not the button: a player still holding Space to jump would
  // otherwise exit before seeing the scores.
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => panelRef.current?.focus(), []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="game-over-title"
        className="w-full max-w-md rounded-2xl border border-white/10 bg-neutral-900/90 p-6 text-white outline-none"
      >
        <h1 id="game-over-title" className="text-center text-2xl font-semibold">Game Over</h1>
        {place > 0 && (
          <p className="mt-1 text-center text-sm text-neutral-400">
            You finished {place} of {players.length}
          </p>
        )}

        <div className={`${COLUMNS} mt-6 pb-2 text-xs text-neutral-400`}>
          <span>#</span>
          <span>Player</span>
          <span className="text-right">Score</span>
          <span className="text-right">Kills</span>
          <span className="text-right">Assists</span>
          <span className="text-right">Deaths</span>
        </div>
        <ol className="max-h-[50vh] space-y-1 overflow-y-auto">
          {players.map((player, index) => {
            const isYou = player.socketId === currentUserId;
            return (
              <li
                key={player.socketId}
                className={`${COLUMNS} rounded-lg py-2 text-sm tabular-nums ${isYou ? 'bg-emerald-400/15 text-emerald-200' : 'bg-white/[0.04] text-neutral-200'}`}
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
        </ol>

        <button
          type="button"
          onClick={onExit}
          className="mt-6 w-full cursor-pointer rounded-xl bg-emerald-400 py-3 font-semibold text-neutral-950 transition-colors hover:bg-emerald-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
        >
          Exit
        </button>
      </div>
    </div>
  );
};

export default GameOverScreen;
