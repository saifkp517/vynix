export const ROOM_KEY = 'rooms';

export const MAX_PLAYERS = 20;
export const MIN_PLAYERS_TO_START = 1;

// Player-made rooms. No bots there, so a match needs a second person.
export const CUSTOM_MIN_PLAYERS = 2;
export const CUSTOM_DURATIONS_MIN = [5, 10, 15, 20];
// New rooms are refused while this many (quick matches included) are open.
export const MAX_OPEN_ROOMS = 10;
// Seats across all player-made rooms. Everyone's moves go to everyone nearby, so
// a full room costs far more than several small ones. Load-tested 2026-12-21 on a
// Ryzen 5300U: 10 rooms of 4 used 65% of a core, one of 20 used 54%, two of 20
// used 105%, and three of 20 pushed replies past 700 ms.
export const MAX_CUSTOM_PLAYERS = 30;
// A waiting room nobody starts is closed after this long.
export const WAITING_ROOM_MAX_MS = 30 * 60_000;
