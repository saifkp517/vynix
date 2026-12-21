// Everyone's last known health, for what mounts later than the news: an
// Opponent starts here instead of at 100, so a stomper carrying a stack is
// right the moment a late joiner (or a re-mounted opponent) sees them.
// Kept by useRoomStore (roster) and useArenaSocket (changes). Plain map, no
// re-renders: the live changes reach each floating bar through remoteHealthEvent.

const known = new Map<string, number>();

export const setKnownHealth = (id: string, health: number): void => {
  known.set(id, health);
};

/** Full health when nothing has been heard about them yet. */
export const knownHealth = (id: string): number => known.get(id) ?? 100;

export const forgetKnownHealth = (id: string): void => {
  known.delete(id);
};

export const clearKnownHealth = (): void => known.clear();
