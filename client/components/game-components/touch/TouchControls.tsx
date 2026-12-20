// Touch overlay: floating joystick (left half), drag-to-look (right half) and
// hold/tap buttons on the right edge. Writes into lib/input.ts, same as the
// keyboard/mouse hook, so TPP doesn't know which platform it's on.
//
// Every control tracks its own pointerId (for touch input this is stable per
// finger, like Touch.identifier), so move + look + buttons work at once.
// Controls capture their pointer, so a drag that leaves the element keeps
// reporting to it.
import React, { useEffect, useRef, useState } from 'react';
import { Flame, Shield, ArrowUp, Maximize, Minimize, Zap } from 'lucide-react';

import {
  addLook,
  placeTrap,
  pressJump,
  setFire,
  setShield,
  setTouchMove,
} from '@/lib/input';
import { useCanFire, useManaStore } from '@/lib/mana';
import { TRAP_MANA_COST } from '../../../../shared/mana';
import { CastCooldownRing } from '../hud/CastCooldownRing';
import { getTouchSensitivity } from '@/lib/controlSettings';
import { fullscreenSupported, isFullscreen, requestGameFullscreen, toggleGameFullscreen } from '@/lib/fullscreen';

// Radians per pixel of finger drag.
const TOUCH_LOOK_SENSITIVITY = 0.006;
// Joystick travel (px) that maps to full speed, and the fraction of it ignored.
const JOYSTICK_RADIUS = 56;
const JOYSTICK_DEADZONE = 0.12;
// Full speed is reached at this fraction of the stick's travel. Requiring the
// thumb at the very edge (1.0) left players crawling most of the time.
const JOYSTICK_FULL_SPEED_AT = 0.55;

const BTN = 'absolute rounded-full border flex items-center justify-center text-white select-none touch-none';

type Point = { x: number; y: number };

const TouchControls: React.FC = () => {
  // Floating joystick: base is where the thumb landed, knob follows it.
  const [stick, setStick] = useState<{ base: Point; knob: Point } | null>(null);
  const stickPointer = useRef<number | null>(null);
  const stickBase = useRef<Point | null>(null);
  const knobRef = useRef<HTMLDivElement>(null);

  const lookPointer = useRef<number | null>(null);
  const lastLook = useRef<Point>({ x: 0, y: 0 });

  const [firing, setFiring] = useState(false);
  const [shielding, setShielding] = useState(false);
  const canFire = useCanFire();
  const firePointer = useRef<number | null>(null);
  const fireLast = useRef<Point>({ x: 0, y: 0 });

  // Fullscreen/landscape lock needs a user gesture, so every control calls this
  // first thing in its pointerdown (before capture/state updates). It retries on
  // each tap until fullscreen sticks, e.g. after a rejection or the user leaving it.
  const onFirstTouch = requestGameFullscreen;

  const [fsAvailable, setFsAvailable] = useState(false);
  const [fs, setFs] = useState(false);
  useEffect(() => {
    setFsAvailable(fullscreenSupported());
    const sync = () => setFs(isFullscreen());
    sync();
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  // ---- Joystick (left half) ----
  const stickDown = (e: React.PointerEvent<HTMLDivElement>) => {
    onFirstTouch();
    if (stickPointer.current !== null) return;
    stickPointer.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    const base = { x: e.clientX, y: e.clientY };
    stickBase.current = base;
    if (knobRef.current) knobRef.current.style.transform = 'translate(0px, 0px)';
    setStick({ base, knob: base });
  };
  // Reads the base from a ref, not state: state is still null until the next
  // render, which silently dropped the first moves after touching down. The
  // knob is moved via its style directly so dragging never re-renders.
  const stickMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const base = stickBase.current;
    if (e.pointerId !== stickPointer.current || !base) return;
    let dx = e.clientX - base.x;
    let dy = e.clientY - base.y;
    const len = Math.hypot(dx, dy);
    if (len > JOYSTICK_RADIUS) {
      dx = (dx / len) * JOYSTICK_RADIUS;
      dy = (dy / len) * JOYSTICK_RADIUS;
    }
    if (knobRef.current) knobRef.current.style.transform = `translate(${dx}px, ${dy}px)`;
    const mag = Math.min(1, len / JOYSTICK_RADIUS);
    if (mag < JOYSTICK_DEADZONE) {
      setTouchMove(0, 0);
    } else {
      // Rescale so output starts at 0 right outside the deadzone.
      const scaled = Math.min(1, (mag - JOYSTICK_DEADZONE) / (JOYSTICK_FULL_SPEED_AT - JOYSTICK_DEADZONE));
      setTouchMove((dx / len) * scaled, (-dy / len) * scaled);
    }
  };
  const stickUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== stickPointer.current) return;
    stickPointer.current = null;
    stickBase.current = null;
    setStick(null);
    setTouchMove(0, 0);
  };

  // ---- Look (right half) ----
  const lookDown = (e: React.PointerEvent<HTMLDivElement>) => {
    onFirstTouch();
    if (lookPointer.current !== null) return;
    lookPointer.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    lastLook.current = { x: e.clientX, y: e.clientY };
  };
  const lookMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== lookPointer.current) return;
    const k = TOUCH_LOOK_SENSITIVITY * getTouchSensitivity();
    addLook(
      (e.clientX - lastLook.current.x) * k,
      (e.clientY - lastLook.current.y) * k,
      'touch',
    );
    lastLook.current = { x: e.clientX, y: e.clientY };
  };
  const lookUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId === lookPointer.current) lookPointer.current = null;
  };

  // ---- Buttons ----
  // Buttons stop propagation so a press never also starts a look drag.
  const fireDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    onFirstTouch();
    if (firePointer.current !== null) return;
    firePointer.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    fireLast.current = { x: e.clientX, y: e.clientY };
    setFire(true);
    setFiring(true);
  };
  // Dragging the thumb while holding fire also aims.
  const fireMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== firePointer.current) return;
    const k = TOUCH_LOOK_SENSITIVITY * getTouchSensitivity();
    addLook(
      (e.clientX - fireLast.current.x) * k,
      (e.clientY - fireLast.current.y) * k,
      'touch',
    );
    fireLast.current = { x: e.clientX, y: e.clientY };
  };
  const fireUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== firePointer.current) return;
    firePointer.current = null;
    setFire(false);
    setFiring(false);
  };

  const shieldPointer = useRef<number | null>(null);
  const shieldDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    onFirstTouch();
    if (shieldPointer.current !== null) return;
    shieldPointer.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setShield(true);
    setShielding(true);
  };
  const shieldUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== shieldPointer.current) return;
    shieldPointer.current = null;
    setShield(false);
    setShielding(false);
  };

  const tap = (action: () => void) => ({
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      onFirstTouch();
      action();
    },
  });

  const trapReady = useManaStore((s) => s.mana >= TRAP_MANA_COST);

  const edge = 'calc(env(safe-area-inset-right) + 1rem)';
  const bottom = 'calc(env(safe-area-inset-bottom) + 1rem)';

  return (
    <div
      className="fixed inset-0 z-[32] select-none touch-none"
      style={{ touchAction: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' }}
      onContextMenu={(e) => e.preventDefault()}
      // Capture phase so the request runs first, before any control's own handler.
      onPointerDownCapture={requestGameFullscreen}
    >
      {/* Left half: floating joystick */}
      <div
        className="absolute inset-y-0 left-0 w-1/2 touch-none"
        onPointerDown={stickDown}
        onPointerMove={stickMove}
        onPointerUp={stickUp}
        onPointerCancel={stickUp}
      />
      {stick && (
        <>
          <div
            className="absolute pointer-events-none rounded-full border-2 border-white/30 bg-white/10"
            style={{
              width: JOYSTICK_RADIUS * 2,
              height: JOYSTICK_RADIUS * 2,
              left: stick.base.x - JOYSTICK_RADIUS,
              top: stick.base.y - JOYSTICK_RADIUS,
            }}
          />
          <div
            ref={knobRef}
            className="absolute pointer-events-none rounded-full bg-white/50"
            style={{ width: 48, height: 48, left: stick.base.x - 24, top: stick.base.y - 24, willChange: 'transform' }}
          />
        </>
      )}

      {/* Right half: look */}
      <div
        className="absolute inset-y-0 right-0 w-1/2 touch-none"
        onPointerDown={lookDown}
        onPointerMove={lookMove}
        onPointerUp={lookUp}
        onPointerCancel={lookUp}
      />

      {/* Fullscreen toggle (top-left, under the health readout) */}
      {fsAvailable && (
        <div
          role="button"
          aria-label={fs ? 'Exit fullscreen' : 'Enter fullscreen'}
          onPointerDown={(e) => {
            e.stopPropagation();
            toggleGameFullscreen();
          }}
          className={`${BTN} bg-black/40 border-white/30 active:bg-white/30`}
          style={{ width: 36, height: 36, left: 'calc(env(safe-area-inset-left) + 0.75rem)', top: 'calc(env(safe-area-inset-top) + 4.25rem)' }}
        >
          {fs ? <Minimize size={18} /> : <Maximize size={18} />}
        </div>
      )}

      {/* Right-edge buttons (bottom to top: fire, shield beside it, jump) */}
      <div
        onPointerDown={fireDown}
        onPointerMove={fireMove}
        onPointerUp={fireUp}
        onPointerCancel={fireUp}
        aria-label="Fire"
        className={`${BTN} transition-opacity ${shielding || !canFire ? 'opacity-35 grayscale bg-white/10 border-white/30' : firing ? 'bg-red-500/60 border-red-300' : 'bg-red-500/30 border-red-300/60'}`}
        style={{ width: 84, height: 84, right: edge, bottom }}
      >
        <Flame size={34} />
        {/* Can't cast while the shield is up: dim the button and strike it through */}
        {(shielding || !canFire) && <span className="absolute w-[70%] h-[3px] bg-white/80 rounded-full rotate-45" />}
        {/* Recharge ring around the button; empty (hidden) when the fireball is ready */}
        <CastCooldownRing size={96} stroke={4} style={{ position: 'absolute', left: -6, top: -6 }} />
      </div>
      <div
        onPointerDown={shieldDown}
        onPointerUp={shieldUp}
        onPointerCancel={shieldUp}
        aria-label="Shield"
        className={`${BTN} ${shielding ? 'bg-sky-400/60 border-sky-200' : 'bg-sky-400/30 border-sky-200/60'}`}
        style={{ width: 68, height: 68, right: `calc(${edge} + 96px)`, bottom }}
      >
        <Shield size={28} />
      </div>
      <div
        {...tap(pressJump)}
        aria-label="Jump"
        className={`${BTN} bg-white/15 border-white/40 active:bg-white/35`}
        style={{ width: 64, height: 64, right: edge, bottom: `calc(${bottom} + 96px)` }}
      >
        <ArrowUp size={28} />
      </div>
      <div
        {...tap(placeTrap)}
        aria-label="Place trap"
        className={`${BTN} transition-opacity ${trapReady ? 'bg-purple-400/30 border-purple-300/60 active:bg-purple-400/60' : 'opacity-40 grayscale bg-white/10 border-white/30'}`}
        style={{ width: 52, height: 52, right: `calc(${edge} + 100px)`, bottom: `calc(${bottom} + 80px)` }}
      >
        <Zap size={24} />
      </div>
    </div>
  );
};

export default TouchControls;
