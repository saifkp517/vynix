// Graphics quality is a single 1-5 level stored in localStorage. Every
// graphics-affecting setting (render resolution, grass density, ...) is
// derived from that one level so they always move together.
export const MIN_GRAPHICS_LEVEL = 1;
export const MAX_GRAPHICS_LEVEL = 5;
export const DEFAULT_GRAPHICS_LEVEL = 3;

const STORAGE_KEY = "graphicsQuality";

// Level 5 (high graphics) = dpr 1, 120000 grass blades; dpr scales linearly
// down to 0.2 at level 1. Grass instead interpolates between a 60000 floor and
// the 120000 ceiling — below 60000 the patch visibly thins into bare ground
// rather than just looking lower-detail, so the lowest level still keeps a
// full-looking field.
const MAX_DPR = 1;
const MIN_GRASS_COUNT = 60000;
const MAX_GRASS_COUNT = 120000;

function clampLevel(level: number): number {
  return Math.min(MAX_GRAPHICS_LEVEL, Math.max(MIN_GRAPHICS_LEVEL, Math.round(level)));
}

export function getGraphicsLevel(): number {
  if (typeof window === "undefined") return DEFAULT_GRAPHICS_LEVEL;
  const stored = Number(window.localStorage.getItem(STORAGE_KEY));
  if (!stored || Number.isNaN(stored)) return DEFAULT_GRAPHICS_LEVEL;
  return clampLevel(stored);
}

export function setGraphicsLevel(level: number): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, String(clampLevel(level)));
}

export function getDprForLevel(level: number): number {
  return (clampLevel(level) / MAX_GRAPHICS_LEVEL) * MAX_DPR;
}

export function getGrassCountForLevel(level: number): number {
  const t = (clampLevel(level) - MIN_GRAPHICS_LEVEL) / (MAX_GRAPHICS_LEVEL - MIN_GRAPHICS_LEVEL);
  return Math.round(MIN_GRASS_COUNT + t * (MAX_GRASS_COUNT - MIN_GRASS_COUNT));
}

// Tree bubble: only trees within this many world units of the player are
// rendered and given client colliders (the server keeps the full tree set for
// shot blocking, so this never changes what exists — only what this client
// draws). Fog is FogExp2 with density 1/37.5, so trees past ~60-75 units are
// effectively invisible anyway; phones get a tighter bubble.
const DESKTOP_TREE_RADIUS = 110;
const TOUCH_TREE_RADIUS = 85;

export function getTreeRadius(isTouch: boolean): number {
  return isTouch ? TOUCH_TREE_RADIUS : DESKTOP_TREE_RADIUS;
}

// How far the player may drift from the last bubble centre before the bubble
// is rebuilt. Radius/3 keeps the bubble edge (radius - inner) beyond the fog
// range at all times so nothing visibly pops in.
export function getTreeRefreshDistance(radius: number): number {
  return radius / 3;
}

// Grass is drawn in a circle of this radius around the player, on every device.
const GRASS_RADIUS = 120;
// Phones draw half the blades over the same circle (sparser grass, same reach).
const TOUCH_GRASS_COUNT_SCALE = 0.5;

export function getGrassRadius(): number {
  return GRASS_RADIUS;
}

export function getGrassCount(level: number, isTouch: boolean): number {
  const base = getGrassCountForLevel(level);
  return Math.round(isTouch ? base * TOUCH_GRASS_COUNT_SCALE : base);
}

// Rain: off at the lowest level; phones get fewer drops over a smaller area
// (the fog hides drops past ~60-75 units anyway).
export function getRainSettings(level: number, isTouch: boolean): { count: number; area: number } {
  if (clampLevel(level) === MIN_GRAPHICS_LEVEL) return { count: 0, area: 0 };
  // Phones keep desktop's drop density (500 over a 300-wide square) over a
  // 120-wide square: 500 * (120/300)^2 = 80 drops.
  return isTouch ? { count: 80, area: 120 } : { count: 500, area: 300 };
}
