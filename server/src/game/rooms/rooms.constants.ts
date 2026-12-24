/** Real players in an arena. Bots never take a seat from one. */
export const MAX_PLAYERS = 20;
/**
 * Real players on the whole server, every arena and room together: about what two full arenas
 * cost (see the load test below). Set MAX_SERVER_PLAYERS on a machine that can take fewer or more.
 */
export const MAX_SERVER_PLAYERS = Number(process.env.MAX_SERVER_PLAYERS) || 40;

// Player-made rooms. No bots there, so starting one needs a second person.
export const CUSTOM_MIN_PLAYERS = 2;
/** Seats there are limited, so someone who does nothing for this long is taken out. */
export const IDLE_KICK_MS = 3 * 60_000;
// New rooms are refused while this many (public arenas included) are open.
export const MAX_OPEN_ROOMS = 10;
// Seats across all player-made rooms. Everyone's moves go to everyone nearby, so
// a full room costs far more than several small ones. Load-tested 2026-12-21 on a
// Ryzen 5300U: 10 rooms of 4 used 65% of a core, one of 20 used 54%, two of 20
// used 105%, and three of 20 pushed replies past 700 ms.
export const MAX_CUSTOM_PLAYERS = 30;
// A waiting room nobody starts is closed after this long.
export const WAITING_ROOM_MAX_MS = 30 * 60_000;
export const SERVER_FULL = 'The server is full right now. Try again in a few minutes.';
