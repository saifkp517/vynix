// Teams, shared by the server (rules) and the client (lobby, looks, scores).
// Only matches played in teams have them; everywhere else nobody has a team.
//
// Self-contained (no imports), like shared/stomp.ts.

export const TEAMS = ['blue', 'orange'] as const;
export type Team = (typeof TEAMS)[number];
export const isTeam = (v: unknown): v is Team => TEAMS.includes(v as Team);

/** How a room is played: everyone for themselves, or two teams. */
export const ROOM_MODES = ['ffa', 'teams'] as const;
export type RoomMode = (typeof ROOM_MODES)[number];
export const isRoomMode = (v: unknown): v is RoomMode => ROOM_MODES.includes(v as RoomMode);

/** Seats on each side: half of a full room (MAX_PLAYERS on the server). */
export const TEAM_SIZE = 10;

export const TEAM_NAME: Record<Team, string> = { blue: 'Blue', orange: 'Orange' };
export const TEAM_COLOR: Record<Team, string> = { blue: '#60a5fa', orange: '#fb923c' };

export type TeamScores = Record<Team, number>;

export const otherTeam = (team: Team): Team => (team === 'blue' ? 'orange' : 'blue');

/** False unless both have a team: without teams everyone is an enemy. */
export const sameTeam = (a: Team | undefined, b: Team | undefined): boolean => !!a && a === b;

export function countTeams(players: Iterable<{ team?: Team }>): Record<Team, number> {
  const count = { blue: 0, orange: 0 };
  for (const { team } of players) if (team) count[team]++;
  return count;
}

/** Nobody can join a side that already has this many real players more than the other. */
export const MAX_SIDE_LEAD = 2;

/** May someone join `team`? `others`: the real players there, without them. */
export function canJoinTeam(team: Team, others: Iterable<{ team?: Team }>): boolean {
  const count = countTeams(others);
  return count[team] - count[otherTeam(team)] < MAX_SIDE_LEAD;
}

/** Where someone new goes: the smaller side; if even, the one that is losing, else blue. */
export function teamForNewcomer(players: Iterable<{ team?: Team }>, scores?: TeamScores): Team {
  const count = countTeams(players);
  if (count.blue !== count.orange) return count.blue < count.orange ? 'blue' : 'orange';
  return scores && scores.orange < scores.blue ? 'orange' : 'blue';
}

