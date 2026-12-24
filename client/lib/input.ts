// Platform-neutral player input. Keyboard/mouse (hooks/usePlayerInput.ts) and
// the touch overlay (components/game-components/touch/TouchControls.tsx) both
// write here; TPP reads it once per frame. Plain module state, not
// React state — it's polled in useFrame, so nothing should re-render.
//
// Everything the readers get back is neutral (zero / false) while input is
// disabled (settings open, game over, player dead).

interface InputState {
  keyMove: { x: number; y: number };
  touchMove: { x: number; y: number };
  look: { dx: number; dy: number };
  fire: boolean;
  firePressed: boolean;
  slam: boolean;
  slamPressed: boolean;
  shield: boolean;
  jump: boolean;
  uiBlocked: boolean;
  dead: boolean;
  lookSource: LookSource;
}

/** Which device last drove aiming/movement; aim assist only runs for 'touch'. */
export type LookSource = 'none' | 'mouse' | 'touch';

const state: InputState = {
  keyMove: { x: 0, y: 0 },
  touchMove: { x: 0, y: 0 },
  look: { dx: 0, dy: 0 },
  fire: false,
  firePressed: false,
  slam: false,
  slamPressed: false,
  shield: false,
  jump: false,
  uiBlocked: false,
  dead: false,
  lookSource: 'none',
};

/** Source of the most recent look / move input. */
export const getLookSource = (): LookSource => state.lookSource;

const enabled = () => !state.uiBlocked && !state.dead;

/** True when gameplay input should be honoured. */
export const isInputEnabled = enabled;

/** Settings / game-over screens set this. */
export function setInputUiBlocked(blocked: boolean) {
  state.uiBlocked = blocked;
  if (blocked) clearTransient();
}

/** TPP mirrors the local player's death here every frame. */
export function setInputDead(dead: boolean) {
  if (state.dead === dead) return;
  state.dead = dead;
  if (dead) clearTransient();
}

function clearTransient() {
  state.look.dx = 0;
  state.look.dy = 0;
  state.jump = false;
  state.firePressed = false;
  state.slamPressed = false;
}

/** Analog move in [-1, 1]; x = right, y = forward. Length is capped at 1. */
export function getMove(out: { x: number; y: number }) {
  if (!enabled()) {
    out.x = 0;
    out.y = 0;
    return out;
  }
  const t = state.touchMove;
  const src = t.x !== 0 || t.y !== 0 ? t : state.keyMove;
  out.x = src.x;
  out.y = src.y;
  return out;
}

export function setKeyMove(x: number, y: number) {
  const len = Math.hypot(x, y);
  const k = len > 1 ? 1 / len : 1;
  state.keyMove.x = x * k;
  state.keyMove.y = y * k;
  if (x !== 0 || y !== 0) state.lookSource = 'mouse';
}

export function setTouchMove(x: number, y: number) {
  const len = Math.hypot(x, y);
  const k = len > 1 ? 1 / len : 1;
  state.touchMove.x = x * k;
  state.touchMove.y = y * k;
  if (x !== 0 || y !== 0) state.lookSource = 'touch';
}

/** Adds look rotation in radians (writers apply their own sensitivity). */
export function addLook(dx: number, dy: number, source: 'mouse' | 'touch' = 'mouse') {
  if (!enabled()) return;
  state.lookSource = source;
  state.look.dx += dx;
  state.look.dy += dy;
}

/** Returns and clears the look rotation accumulated since the last call. */
export function consumeLook(out: { dx: number; dy: number }) {
  out.dx = state.look.dx;
  out.dy = state.look.dy;
  state.look.dx = 0;
  state.look.dy = 0;
  return out;
}

export function setFire(held: boolean) {
  if (held && !state.fire) state.firePressed = true;
  state.fire = held;
}
export const isFiring = () => enabled() && state.fire;

/** True once per press, even one released before the next frame. */
export function consumeFirePress() {
  const was = state.firePressed;
  state.firePressed = false;
  return was && enabled();
}

export function setSlam(held: boolean) {
  if (held && !state.slam) state.slamPressed = true;
  state.slam = held;
}
export const isSlamHeld = () => enabled() && state.slam;

/** True once per press, even one released before the next frame. */
export function consumeSlamPress() {
  const was = state.slamPressed;
  state.slamPressed = false;
  return was && enabled();
}

export function setShield(held: boolean) {
  state.shield = held;
}
export const isShielding = () => enabled() && state.shield;

export function pressJump() {
  if (enabled()) state.jump = true;
}

export function consumeJump() {
  const was = state.jump;
  state.jump = false;
  return was && enabled();
}

/** Drops every held input — used on blur and when the game view unmounts. */
export function resetInput() {
  state.keyMove.x = state.keyMove.y = 0;
  state.touchMove.x = state.touchMove.y = 0;
  state.fire = false;
  state.slam = false;
  state.shield = false;
  state.uiBlocked = false;
  state.dead = false;
  clearTransient();
}

/** Whether the current move comes from the touch joystick (else keyboard). */
export function isTouchMoving(): boolean {
  return state.touchMove.x !== 0 || state.touchMove.y !== 0;
}
