// The tiny freeze on your own kills and slams. Only effects ask for it (blasts, dirt,
// debris, the balls' knocks): movement, input, the camera, fireballs in flight
// and everything sent to the server run on.
const FREEZE_MS = 50;
/** Lets the blast that did it grow bright before it holds still. */
const DELAY_MS = 60;

let from = -Infinity;

/** Freezes the effects for a moment. Several in quick succession share one freeze. */
export function startHitStop(now = performance.now()) {
  if (now > from + FREEZE_MS) from = now + DELAY_MS;
}

/** How far effects move on in a frame of `dt` seconds: nothing during the freeze. */
export function effectDelta(dt: number, now = performance.now()): number {
  return now >= from && now < from + FREEZE_MS ? 0 : dt;
}
