// Fullscreen + landscape lock for touch devices. Browsers only allow both from
// a user gesture, so callers invoke this synchronously at the top of a
// pointerdown/click handler. Safe to call on every tap: it no-ops while already
// fullscreen and throttles retries so a rejected request doesn't spam.

const RETRY_MS = 1000;
let lastAttempt = -Infinity;

export const fullscreenSupported = () =>
  typeof document !== 'undefined' && !!document.documentElement.requestFullscreen;

export const isFullscreen = () => typeof document !== 'undefined' && !!document.fullscreenElement;

export function requestGameFullscreen(): void {
  if (!fullscreenSupported() || document.fullscreenElement) return;
  const now = performance.now();
  if (now - lastAttempt < RETRY_MS) return;
  lastAttempt = now;
  try {
    Promise.resolve(document.documentElement.requestFullscreen({ navigationUI: 'hide' }))
      .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> })?.lock?.('landscape'))
      .catch(() => {});
  } catch {
    // Unsupported or blocked (e.g. iOS Safari); ignore.
  }
}

export function exitGameFullscreen(): void {
  if (!document.fullscreenElement) return;
  try {
    screen.orientation?.unlock?.();
  } catch {}
  document.exitFullscreen?.().catch(() => {});
}

export function toggleGameFullscreen(): void {
  if (document.fullscreenElement) exitGameFullscreen();
  else {
    lastAttempt = -Infinity;
    requestGameFullscreen();
  }
}
