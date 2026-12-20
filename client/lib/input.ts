// Platform-neutral player input. Keyboard/mouse (hooks/usePlayerInput.ts) and
// the touch overlay (components/game-components/touch/TouchControls.tsx) both
// write here; TPP reads it once per frame. Plain module state, not
// React state — it's polled in useFrame, so nothing should re-render.
//
// While stunned (by a trap) movement, firing, shielding and jumping read as
// neutral; looking around still works. A broken shield (no mana) reads as not held.
//
// Everything the readers get back is neutral (zero / false) while input is
// disabled (chat or scoreboard open, game over, player dead).

interface InputState {
  keyMove: { x: number; y: number };
  touchMove: { x: number; y: number };
  look: { dx: number; dy: number };
  fire: boolean;
  shield: boolean;
  jump: boolean;
  uiBlocked: boolean;
  dead: boolean;
  /** Local-clock ms when a trap stun ends. */
  stunnedUntil: number;
  lookSource: LookSource;
}

/** Which device last drove aiming/movement; aim assist only runs for 'touch'. */
export type LookSource = 'none' | 'mouse' | 'touch';

const state: InputState = {
  keyMove: { x: 0, y: 0 },
  touchMove: { x: 0, y: 0 },
  look: { dx: 0, dy: 0 },
  fire: false,
  shield: false,
  jump: false,
  uiBlocked: false,
  dead: false,
  stunnedUntil: 0,
  lookSource: 'none',
};

import { emitPlaceTrap } from '@/lib/arenaEmit';
import { canAffordTrap, spendMana } from '@/lib/mana';
import { TRAP_MANA_COST } from '../../shared/mana';

/** Source of the most recent look / move input. */
export const getLookSource = (): LookSource => state.lookSource;

const enabled = () => !state.uiBlocked && !state.dead;

/** True when gameplay input should be honoured. */
export const isInputEnabled = enabled;

/** Chat / scoreboard / game-over screens set this. */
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

/** A trap stunned us for this long (0 clears it). */
export function setStunnedUntil(until: number) {
  state.stunnedUntil = until;
  if (until > Date.now()) state.jump = false;
}
export const isStunnedLocal = () => state.stunnedUntil > Date.now();

/** Drops a stun trap at our feet. The server enforces the mana cost and limits; this just skips pointless emits. */
export function placeTrap() {
  if (!enabled() || isStunnedLocal() || !canAffordTrap()) return;
  emitPlaceTrap();
  spendMana(TRAP_MANA_COST);
}

function clearTransient() {
  state.look.dx = 0;
  state.look.dy = 0;
  state.jump = false;
}

/** Analog move in [-1, 1]; x = right, y = forward. Length is capped at 1. */
export function getMove(out: { x: number; y: number }) {
  if (!enabled() || isStunnedLocal()) {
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
  state.fire = held;
}
export const isFiring = () => enabled() && !isStunnedLocal() && state.fire;

export function setShield(held: boolean) {
  state.shield = held;
}
// A broken shield stays down until mana recovers, even with the button held.
export const isShielding = () => enabled() && !isStunnedLocal() && state.shield;

export function pressJump() {
  if (enabled() && !isStunnedLocal()) state.jump = true;
}

export function consumeJump() {
  const was = state.jump;
  state.jump = false;
  return was && enabled() && !isStunnedLocal();
}

/** Drops every held input — used on blur and when the game view unmounts. */
export function resetInput() {
  state.keyMove.x = state.keyMove.y = 0;
  state.touchMove.x = state.touchMove.y = 0;
  state.fire = false;
  state.shield = false;
  state.uiBlocked = false;
  state.dead = false;
  state.stunnedUntil = 0;
  clearTransient();
}

/** Whether the current move comes from the touch joystick (else keyboard). */
export function isTouchMoving(): boolean {
  return state.touchMove.x !== 0 || state.touchMove.y !== 0;
}
