import type { Player } from '@/hooks/useRoomStore';
import { otherTeam, type Team } from '../../../../shared/teams';

// Highest score first; then most kills, then fewest deaths.
export const sortByScore = (players: Player[]): Player[] =>
  [...players].sort(
    (a, b) => (b.score ?? 0) - (a.score ?? 0) || b.kills - a.kills || a.deaths - b.deaths,
  );

/** The standings: one list, or one per team with ours first. */
export function standings(players: Player[], myTeam: Team | undefined): { team?: Team; players: Player[] }[] {
  if (!myTeam) return [{ players: sortByScore(players) }];
  return [myTeam, otherTeam(myTeam)].map((team) => ({
    team,
    players: sortByScore(players.filter((p) => p.team === team)),
  }));
}
