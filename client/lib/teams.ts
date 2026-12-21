// Which side we and everyone else are on. Without teams nobody has one, and
// everyone is an enemy. Our id comes from the player store: the socket forgets
// its own once it disconnects, which it does as the match ends.
import { usePlayerStore } from '@/hooks/usePlayerStore';
import { useRoomStore } from '@/hooks/useRoomStore';
import { sameTeam, type Team } from '../../shared/teams';

/** Teammates' names and health bars. */
export const TEAMMATE_COLOR = '#22e06b';

const teamOf = (players: { socketId: string; team?: Team }[], id: string | null) =>
  players.find((p) => p.socketId === id)?.team;

/** Our team, or undefined in a free-for-all. */
export function useMyTeam(): Team | undefined {
  const me = usePlayerStore((s) => s.socketId);
  return useRoomStore((s) => teamOf(s.players, me));
}

export function useIsTeammate(id: string): boolean {
  const mine = useMyTeam();
  return useRoomStore((s) => sameTeam(mine, teamOf(s.players, id)));
}
