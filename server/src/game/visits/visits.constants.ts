/** How long the body of a player who dropped stays in the arena, and can be killed. */
export const BODY_STAYS_MS = 20_000;
/** How long after dropping they can still come back to the same life. */
export const VISIT_KEPT_MS = 60_000;

// Pressing Leave in the middle of a fight must not save anyone from it.
/** This soon after hitting someone or being hit, leaving leaves the body behind... */
export const LEAVE_COMBAT_WINDOW_MS = 5_000;
/** ...for this long. */
export const LEAVE_BODY_MS = 5_000;

// socket.io notices a silent loss (Wi-Fi gone, laptop shut) after between
// PING_TIMEOUT_MS and both together: 8 to 15 s. The defaults take up to 45 s.
// The timeout must outlast a browser that is busy loading the arena.
export const PING_INTERVAL_MS = 7_000;
export const PING_TIMEOUT_MS = 8_000;
