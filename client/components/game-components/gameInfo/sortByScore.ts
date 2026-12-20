import type { Player } from '@/hooks/useRoomStore';

// Highest score first; then most kills, then fewest deaths.
export const sortByScore = (players: Player[]): Player[] =>
  [...players].sort(
    (a, b) => (b.score ?? 0) - (a.score ?? 0) || b.kills - a.kills || a.deaths - b.deaths,
  );
