// Keyboard + mouse -> lib/input.ts. Mounted once for the match (TPP). The
// touch overlay writes to the same module, so TPP/Gun never care which
// platform the input came from.
import { useEffect } from 'react';
import {
  addLook,
  pressGrenade,
  pressJump,
  pressReload,
  resetInput,
  setFire,
  setKeyMove,
  setShield,
} from '@/lib/input';
import { getMouseSensitivity } from '@/lib/controlSettings';

// Radians per pixel of mouse movement.
const MOUSE_LOOK_SENSITIVITY = 0.004;

export function usePlayerInput() {
  useEffect(() => {
    const keys = { forward: false, backward: false, left: false, right: false };
    const syncMove = () =>
      setKeyMove(Number(keys.right) - Number(keys.left), Number(keys.forward) - Number(keys.backward));

    const setKey = (code: string, down: boolean) => {
      switch (code) {
        case 'KeyW': keys.forward = down; break;
        case 'KeyS': keys.backward = down; break;
        case 'KeyA': keys.left = down; break;
        case 'KeyD': keys.right = down; break;
        default: return;
      }
      syncMove();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      setKey(e.code, true);
      if (e.repeat) return;
      if (e.code === 'Space') pressJump();
      else if (e.code === 'KeyG') pressGrenade();
      else if (e.code === 'KeyR') pressReload();
    };
    const handleKeyUp = (e: KeyboardEvent) => setKey(e.code, false);

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button === 0) setFire(true);
      else if (e.button === 2) setShield(true);
    };
    const handleMouseUp = (e: MouseEvent) => {
      if (e.button === 0) setFire(false);
      else if (e.button === 2) setShield(false);
    };

    const handleMouseMove = (e: MouseEvent) => {
      const k = MOUSE_LOOK_SENSITIVITY * getMouseSensitivity();
      addLook(e.movementX * k, e.movementY * k);
    };

    const handleBlur = () => {
      keys.forward = keys.backward = keys.left = keys.right = false;
      resetInput();
    };

    // Right mouse is the shield, so the browser menu must stay out of the way.
    const handleContextMenu = (e: Event) => e.preventDefault();

    // Touch browsers replay taps as emulated mouse events; the touch overlay
    // owns pointer input there, so leave the mouse out of it.
    const useMouse = !window.matchMedia('(pointer: coarse)').matches;

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    if (useMouse) {
      window.addEventListener('mousedown', handleMouseDown);
      window.addEventListener('mouseup', handleMouseUp);
      window.addEventListener('contextmenu', handleContextMenu);
      document.addEventListener('mousemove', handleMouseMove);
    }

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('mousemove', handleMouseMove);
      resetInput();
    };
  }, []);
}
