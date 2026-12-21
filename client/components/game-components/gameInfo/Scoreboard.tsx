// Player list + kill feed panel. Reads useRoomStore; no socket import —
// playerJoined/playerDead are populated by useArenaSocket.
import React, { RefObject, useEffect } from 'react';
import { Users, X, Skull, Crosshair } from 'lucide-react';
import { LEVEL_FIREBALL_COLOR } from '../../../../shared/levels';
import { styleTier } from '../../../../shared/scoring';
import { Vector3 } from 'three';

import { useRoomStore } from '@/hooks/useRoomStore';
import { standings } from './sortByScore';
import { TeamHeading } from './TeamHeading';
import { useMyTeam } from '@/lib/teams';
import { useIsTouch } from '@/hooks/useIsTouch';

interface ScoreboardProps {
  roomId: string | null;
  currentUserId: string | null;
  isVisible: boolean;
  onToggle: () => void;
  onClose: () => void;
}

interface Player {
  socketId: string;
  room: string;
  position: Vector3;
  velocity: Vector3;
  cameraDirection: Vector3;
  username: string;
  isDead: boolean;
  kills: number;
  deaths: number;
  health: number;
}

const Scoreboard: React.FC<ScoreboardProps> = ({
  roomId,
  currentUserId,
  isVisible,
  onToggle,
  onClose,
}) => {
  const isTouch = useIsTouch();
  const killFeed = useRoomStore((s) => s.killFeed);
  const teamScores = useRoomStore((s) => s.teamScores);
  const myTeam = useMyTeam();

  const handleToggle = () => {
    onToggle();
  };

  const handleClose = () => {
    onClose();
  };

  // ========== kill feed housekeeping ============
  // playerJoined and playerDead (kills/deaths + feed entry) are populated by
  // useArenaSocket, into useRoomStore; this component just reads from there.

  // Auto-remove old kill feed items after 10 seconds
  useEffect(() => {
    const interval = setInterval(() => {
      useRoomStore.getState().pruneKillFeed(10000);
    }, 1000);

    return () => clearInterval(interval);
  }, []);

  // ====================================================

  // Sort players by kills (descending), then by deaths (ascending)
  const players = useRoomStore.getState().players;
  const groups = standings(players, myTeam);

  // Calculate K/D ratio
  const getKDRatio = (kills: number, deaths: number): string => {
    if (deaths === 0) return kills > 0 ? kills.toString() : '0.00';
    return (kills / deaths).toFixed(2);
  };

  // Get player status color
  const getStatusColor = (player: Player): string => {
    if (player.health <= 0) return 'bg-red-400';
    if (player.health > 75) return 'bg-green-400';
    if (player.health > 50) return 'bg-yellow-400';
    if (player.health > 25) return 'bg-orange-400';
    return 'bg-red-400';
  };

  return (
    <>
      {/* Toggle Button - Left Side. Above TouchControls (z-32), whose joystick area would take the taps. */}
      <div className="fixed left-0 top-1/2 transform -translate-y-1/2 z-[33]">
        <button
          type="button"
          aria-label="Scoreboard"
          onClick={handleToggle}
          className="bg-black/50 p-2 pointer-coarse:px-3 pointer-coarse:py-3.5 rounded-r-lg border-r border-white/10 hover:bg-black/50 transition-colors"
        >
          <Users size={16} className="text-white/70" />
        </button>
      </div>

      {/* Kill Feed - Right Side */}
      <div className={isTouch ? "fixed right-2 top-[150px] z-30 w-44" : "fixed right-4 top-4 z-30 w-64"}>
        <div className="space-y-1">
          {(isTouch ? killFeed.slice(0, 2) : killFeed).map((kill, index) => (
            <div
              key={kill.id}
              className={`bg-black/40 rounded-lg border border-red-500/20 ${isTouch ? "px-1.5 py-0.5" : "p-2"} animate-in slide-in-from-right-2 fade-in-0 duration-300`}
              style={{
                opacity: Math.max(0.3, 1 - (index * 0.15)), // Fade older items
              }}
            >
              <div className="flex items-center gap-2 text-xs">
                <span className={`font-medium truncate max-w-20 ${kill.killerId === currentUserId ? 'text-blue-300' : 'text-gray-300'}`}>
                  {kill.killerName}
                </span>
                <Skull size={12} className="text-red-400 flex-shrink-0" />
                <span className={`font-medium truncate max-w-20 ${kill.victimId === currentUserId ? 'text-blue-300' : 'text-gray-300'}`}>
                  {kill.victimName}
                </span>
                {kill.bonuses?.includes('kingslayer') && <span title="Kingslayer">👑</span>}
                {kill.bonuses?.some((b) => styleTier(b) >= 3) && <Crosshair size={12} className="text-sky-300 flex-shrink-0" aria-label="Direct hit or long drop" />}
                {kill.bonuses?.includes('level3') && (
                  <span className="text-[10px] font-bold" style={{ color: LEVEL_FIREBALL_COLOR[3] }} title="Level 3 kill">L3</span>
                )}
              </div>
              {!!kill.assisterNames?.length && (
                <div className="text-[10px] text-gray-400 truncate">+ {kill.assisterNames.join(', ')}</div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Scoreboard Panel */}
      {isVisible && (
        <div className="fixed left-0 top-0 h-full w-80 bg-black/50 border-r border-black/10 z-40">
          <div className="p-4">
            {/* Header */}
            <div className="flex justify-between items-center mb-4">
              <div className="flex items-center gap-2">
                <Users size={16} className="text-white/70" />
                <span className="text-white font-medium">Scoreboard</span>
                <span className="text-gray-400 text-sm">({players.length})</span>
              </div>
              <button
                type="button"
                aria-label="Close scoreboard"
                onClick={handleClose}
                className="p-3 -m-3 text-gray-500 hover:text-gray-300 transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            {/* Table Header */}
            <div className="grid grid-cols-12 gap-2 mb-2 pb-2 border-b border-white/10 text-xs text-gray-400 font-medium">
              <div className="col-span-1">#</div>
              <div className="col-span-3">Player</div>
              <div className="col-span-2 text-center">Score</div>
              <div className="col-span-2 text-center">K/A/D</div>
              <div className="col-span-2 text-center">Ratio</div>
              <div className="col-span-2 text-center">HP</div>
            </div>

            {/* Player List */}
            <div className="space-y-1 max-h-[calc(100vh-160px)] overflow-y-auto">
              {groups.map(({ team, players: ranked }) => (
              <React.Fragment key={team ?? 'all'}>
              {team && <TeamHeading team={team} mine={team === myTeam} points={teamScores?.[team] ?? 0} />}
              {ranked.map((player, index) => {
                const isCurrentPlayer = player.socketId === currentUserId;
                const kdRatio = getKDRatio(player.kills, player.deaths);

                return (
                  <div
                    key={player.socketId}
                    className={`grid grid-cols-12 gap-2 items-center p-2 rounded text-xs transition-colors ${isCurrentPlayer
                      ? 'bg-blue-500/20 border border-blue-500/30'
                      : 'bg-black/50 hover:bg-black/30'
                      }`}
                  >
                    {/* Rank */}
                    <div className="col-span-1">
                      <span className={`font-medium ${index === 0 ? 'text-yellow-400' :
                        index === 1 ? 'text-gray-300' :
                          index === 2 ? 'text-amber-600' :
                            'text-gray-500'
                        }`}>
                        {index + 1}
                      </span>
                    </div>

                    {/* Player Name & Status */}
                    <div className="col-span-3 flex items-center gap-2 min-w-0">
                      <div
                        className={`w-2 h-2 rounded-full ${getStatusColor(player)}`}
                        title={player.health <= 0 ? 'Dead' : `Health: ${player.health}%`}
                      />
                      <span className={`truncate font-medium ${isCurrentPlayer ? 'text-blue-300' : 'text-gray-300'
                        }`}>
                        {player.username}
                      </span>
                      {isCurrentPlayer && (
                        <span className="text-[10px] bg-blue-500/30 text-blue-300 px-1 py-0.5 rounded">
                          YOU
                        </span>
                      )}
                      {player.health <= 0 && (
                        <span className="text-[10px] bg-red-500/30 text-red-300 px-1 py-0.5 rounded">
                          DEAD
                        </span>
                      )}
                    </div>

                    {/* Score */}
                    <div className="col-span-2 text-center">
                      <span className="text-white font-semibold tabular-nums">{player.score ?? 0}</span>
                    </div>

                    {/* Kills/Assists/Deaths */}
                    <div className="col-span-2 text-center">
                      <span className="text-green-400 font-medium">{player.kills}</span>
                      <span className="text-gray-500">/</span>
                      <span className="text-sky-300 font-medium">{player.assists ?? 0}</span>
                      <span className="text-gray-500">/</span>
                      <span className="text-red-400 font-medium">{player.deaths}</span>
                    </div>

                    {/* K/D Ratio */}
                    <div className="col-span-2 text-center">
                      <span className={`font-medium ${parseFloat(kdRatio) >= 2.0 ? 'text-green-400' :
                        parseFloat(kdRatio) >= 1.0 ? 'text-yellow-400' :
                          'text-gray-400'
                        }`}>
                        {kdRatio}
                      </span>
                    </div>

                    {/* Health */}
                    <div className="col-span-2">
                      {player.health <= 0 ? (
                        <span className="text-red-400 text-center block">—</span>
                      ) : (
                        <div className="flex items-center gap-1">
                          <div className="flex-1 bg-black/40 rounded-full h-1.5">
                            <div
                              className={`h-1.5 rounded-full transition-all ${player.health > 75 ? 'bg-green-400' :
                                player.health > 50 ? 'bg-yellow-400' :
                                  player.health > 25 ? 'bg-orange-400' :
                                    'bg-red-400'
                                }`}
                              style={{ width: `${Math.max(0, Math.min(100, player.health))}%` }} // a stomper's stack goes past 100: stay in the box
                            />
                          </div>
                          <span className={`text-[10px] font-medium tabular-nums ${player.health > 50 ? 'text-gray-300' : 'text-red-300'
                            }`}>
                            {player.health}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
              </React.Fragment>
              ))}
            </div>

            {/* Footer Stats */}
            <div className="mt-4 pt-3 border-t border-white/10 text-xs text-gray-500">
              <div className="flex justify-between">
                <span>Alive: {players.filter(p => p.health > 0).length}</span>
                <span>Dead: {players.filter(p => p.health <= 0).length}</span>
              </div>
              <div className="mt-1">
                <span>Total Kills: {players.reduce((sum, p) => sum + p.kills, 0)}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default Scoreboard;