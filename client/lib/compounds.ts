// Client-side holder for the hand-placed compounds (client/public/compounds.json,
// shared with the server). Loaded once by the game page; read by the renderer,
// the radar and the respawn picker, none of which are React-parent/child.
import type { Compound, CompoundsFile } from '../../shared/compounds';
import { insideBounds } from '../../shared/compounds';

let loaded: Compound[] = [];

export function setCompounds(compounds: Compound[]): void {
  loaded = compounds;
}

export function getCompounds(): Compound[] {
  return loaded;
}

export async function fetchCompounds(): Promise<Compound[]> {
  const res = await fetch('/compounds.json');
  if (!res.ok) throw new Error(`compounds.json: ${res.status}`);
  return ((await res.json()) as CompoundsFile).compounds;
}

/** True if (x, z) is inside any compound's bounds grown by `margin`. */
export function isInsideCompound(x: number, z: number, margin = 0): boolean {
  return loaded.some((c) => insideBounds(c.bounds, x, z, margin));
}
