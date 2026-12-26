// Graphics settings, stored in localStorage and read when a match starts: surface
// textures, render resolution and anti-aliasing. How far the world is drawn is
// the same for everyone.

const isTouchDevice = () => window.matchMedia("(pointer: coarse)").matches;

// Bark and ground textures (lib/detailTexture.ts), never loaded while off.
// Off unless switched on, and always off on phones and tablets.
const TEXTURES_KEY = "textures";
/** Where the old five quality levels were kept; the top one had the textures. */
const OLD_QUALITY_KEY = "graphicsQuality";

export function getTextures(): boolean {
  if (typeof window === "undefined" || isTouchDevice()) return false;
  const stored = window.localStorage.getItem(TEXTURES_KEY);
  return stored === null ? window.localStorage.getItem(OLD_QUALITY_KEY) === "5" : stored === "1";
}

export function setTextures(on: boolean): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(TEXTURES_KEY, on ? "1" : "0");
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

/** Stretches the terrain's detail distances. */
export const DISTANCE_SCALE = 1.7;

/**
 * Density of the arena's FogExp2: thin enough to see far, with enough left to
 * hide where trees load in.
 */
export const FOG_DENSITY = 0.0055;

// Past 2.3 / density an object shows through the fog under 1%, so the camera
// stops drawing there.
export const VIEW_DISTANCE = 2.3 / FOG_DENSITY;

// Tree bubble: only trees within this many world units of the player are
// rendered and given client colliders (the server keeps the full tree set for
// shot blocking, so this never changes what exists — only what this client
// draws). Trees past this are not loaded at all; the ground still covers the
// whole map.
export const TREE_RADIUS = 125 * DISTANCE_SCALE;

// How far the player may drift from the last bubble centre before the bubble
// is rebuilt. Radius/3 keeps the bubble edge (radius - inner) beyond the fog
// range at all times so nothing visibly pops in.
export function getTreeRefreshDistance(radius: number): number {
  return radius / 3;
}
