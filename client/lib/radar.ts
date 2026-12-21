// Where everyone in the match is, from the server's once-a-second 'radar'.
// Players nearby also send live moves (playerDataRef); this fills in the rest.
// Only for the radar and teammates' names: never draw bodies from it.
interface Dot {
  fromX: number; fromZ: number;
  x: number; z: number;
  at: number;
}

const INTERVAL_MS = 1000;
const dots = new Map<string, Dot>();

/** How far between its last two known spots a dot should be now, so it glides instead of jumping. */
function at(d: Dot, now: number): { x: number; z: number } {
  const t = Math.min(1, (now - d.at) / INTERVAL_MS);
  return { x: d.fromX + (d.x - d.fromX) * t, z: d.fromZ + (d.z - d.fromZ) * t };
}

// Further than anyone can run in a second: they respawned, so don't glide.
const JUMP = 80;

export function setRadar(list: [id: string, x: number, z: number][]): void {
  const now = performance.now();
  const seen = new Set<string>();
  for (const [id, x, z] of list) {
    seen.add(id);
    const old = dots.get(id);
    const from = old && Math.hypot(x - old.x, z - old.z) < JUMP ? at(old, now) : { x, z };
    dots.set(id, { fromX: from.x, fromZ: from.z, x, z, at: now });
  }
  for (const id of dots.keys()) if (!seen.has(id)) dots.delete(id); // dead or gone
}

export function radarPositions(): { id: string; x: number; z: number }[] {
  const now = performance.now();
  return [...dots].map(([id, d]) => ({ id, ...at(d, now) }));
}

/** Null for the dead. */
export function radarPosition(id: string): { x: number; z: number } | null {
  const d = dots.get(id);
  return d ? at(d, performance.now()) : null;
}

export const removeFromRadar = (id: string) => void dots.delete(id);
export const resetRadar = () => dots.clear();
