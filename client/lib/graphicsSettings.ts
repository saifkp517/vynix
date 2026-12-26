// Graphics quality is a single 1-5 level stored in localStorage. It sets how
// far the world is drawn (terrain detail, tree bubble), and Ultra adds surface
// textures; phones stop at High. Render resolution is a separate setting (below).
export const MIN_GRAPHICS_LEVEL = 1;
export const MAX_GRAPHICS_LEVEL = 5;
/** The highest level on phones and tablets: Ultra's textures are not for them. */
export const MAX_TOUCH_GRAPHICS_LEVEL = 4;
export const DEFAULT_GRAPHICS_LEVEL = 4;

const STORAGE_KEY = "graphicsQuality";


function clampLevel(level: number): number {
  return Math.min(MAX_GRAPHICS_LEVEL, Math.max(MIN_GRAPHICS_LEVEL, Math.round(level)));
}

export function getGraphicsLevel(): number {
  if (typeof window === "undefined") return DEFAULT_GRAPHICS_LEVEL;
  const stored = Number(window.localStorage.getItem(STORAGE_KEY));
  if (!stored || Number.isNaN(stored)) return DEFAULT_GRAPHICS_LEVEL;
  const isTouch = window.matchMedia("(pointer: coarse)").matches;
  return Math.min(clampLevel(stored), isTouch ? MAX_TOUCH_GRAPHICS_LEVEL : MAX_GRAPHICS_LEVEL);
}

export function setGraphicsLevel(level: number): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, String(clampLevel(level)));
}

/** Bark and ground textures (lib/detailTexture.ts). Lower levels never load them. */
export function hasDetailTextures(level: number): boolean {
  return clampLevel(level) === MAX_GRAPHICS_LEVEL;
}

// Render resolution: a fraction of the device pixel ratio, stored on its own.
export const RESOLUTION_STEPS = [0.2, 0.4, 0.6, 0.8, 1];
export const DEFAULT_RESOLUTION = 1;
const RESOLUTION_KEY = "renderResolution";

function snapResolution(r: number): number {
  return RESOLUTION_STEPS.reduce((best, s) => (Math.abs(s - r) < Math.abs(best - r) ? s : best));
}

export function getRenderResolution(): number {
  if (typeof window === "undefined") return DEFAULT_RESOLUTION;
  const stored = Number(window.localStorage.getItem(RESOLUTION_KEY));
  if (!stored || Number.isNaN(stored)) return DEFAULT_RESOLUTION;
  return snapResolution(stored);
}

export function setRenderResolution(r: number): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(RESOLUTION_KEY, String(snapResolution(r)));
}

// Anti-aliasing (smooth edges), stored on its own. Off unless switched on: it
// costs GPU time. Fixed when the canvas is created, so it applies next match.
const ANTIALIAS_KEY = "antialias";

export function getAntialias(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(ANTIALIAS_KEY) === "1";
}

export function setAntialias(on: boolean): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(ANTIALIAS_KEY, on ? "1" : "0");
}

// Draw distance multiplier per quality level (Medium = 1, the old fixed reach).
// Higher levels build fine terrain and load trees further out, so the edge
// where things appear sits deeper in the fog.
const DISTANCE_SCALE = [0.7, 0.85, 1, 1.7, 1.7];

// Fog thickness per quality level (Medium = 1, the old haze): thick on Very
// Low to hide the short draw distance, thinning step by step up to High and
// Ultra, where you see furthest. Those still have some fog, which hides where trees load in.
const FOG_DENSITY_SCALE = [1.8, 1.35, 1, 0.55, 0.55];

export function getFogDensityScale(level: number): number {
  return FOG_DENSITY_SCALE[clampLevel(level) - MIN_GRAPHICS_LEVEL];
}

// Ground's fog is FogExp2 with density 1/(fogDistance * 4) at fogDistance 25,
// times the level's scale. Past 2.3 / density an object shows through under 1%,
// so the camera stops drawing there: thick fog then really is cheaper (far
// terrain chunks, mountains and trees beyond it are culled, not just greyed).
const BASE_FOG_DENSITY = 1 / 100;

export function getViewDistance(level: number): number {
  return 2.3 / (BASE_FOG_DENSITY * getFogDensityScale(level));
}

export function getDistanceScale(level: number): number {
  return DISTANCE_SCALE[clampLevel(level) - MIN_GRAPHICS_LEVEL];
}

// Tree bubble: only trees within this many world units of the player are
// rendered and given client colliders (the server keeps the full tree set for
// shot blocking, so this never changes what exists — only what this client
// draws). Trees past this are not loaded at all; the ground still covers the
// whole map. Same reach on phones and desktop.
const DESKTOP_TREE_RADIUS = 125;
const TOUCH_TREE_RADIUS = 125;

export function getTreeRadius(isTouch: boolean, level: number = getGraphicsLevel()): number {
  return (isTouch ? TOUCH_TREE_RADIUS : DESKTOP_TREE_RADIUS) * getDistanceScale(level);
}

// How far the player may drift from the last bubble centre before the bubble
// is rebuilt. Radius/3 keeps the bubble edge (radius - inner) beyond the fog
// range at all times so nothing visibly pops in.
export function getTreeRefreshDistance(radius: number): number {
  return radius / 3;
}
