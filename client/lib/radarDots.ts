// Which players the radar draws, and how big. Pure functions; RadarUI draws them.

/** Always shown closer than this: a fireball flies at most ~84 units (shared/fireball.ts). */
const FIGHT_RANGE = 100;
/** With fewer than this many in a fight, the closest others fill the radar up to it. */
const MIN_SHOWN = 5;
/** Someone already shown counts as this much closer, so two similar distances don't flicker. */
const KEEP_BONUS = 0.9;
/** Smaller = dots shrink sooner. At 70, everyone past ~200 units is about as small as it gets. */
const SHRINK_DISTANCE = 70;

/** Everyone in fighting range, topped up to MIN_SHOWN with the closest others, plus the king. */
export function pickShown(
  players: { playerId: string; distance: number }[],
  shown: ReadonlySet<string>,
  kingId: string | null,
): Set<string> {
  const ranked = players
    .map((p) => ({ id: p.playerId, d: shown.has(p.playerId) ? p.distance * KEEP_BONUS : p.distance }))
    .sort((a, b) => a.d - b.d);
  const picked = new Set(ranked.filter((p, i) => i < MIN_SHOWN || p.d <= FIGHT_RANGE).map((p) => p.id));
  if (kingId && players.some((p) => p.playerId === kingId)) picked.add(kingId);
  return picked;
}

/** 1 right next to us, falling smoothly towards 0 far away. */
export const closeness = (distance: number): number => Math.exp(-distance / SHRINK_DISTANCE);
