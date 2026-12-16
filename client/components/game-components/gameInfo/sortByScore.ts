import type { Player } from '@/hooks/useRoomStore';

// Most kills first; fewer deaths breaks a tie.
export const sortByScore = (players: Player[]): Player[] =>
  [...players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
