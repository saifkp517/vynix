// Look-sensitivity multipliers, one for touch drag and one for mouse. Stored in
// localStorage; the current value is also cached in module state so the input
// code can read it every event without touching storage, and a change applies
// immediately without a reload. 1.0 = the original feel.
export const MIN_SENSITIVITY = 0.25;
export const MAX_SENSITIVITY = 3;
export const SENSITIVITY_STEP = 0.05;
export const DEFAULT_SENSITIVITY = 1;

export type SensitivityKind = 'touch' | 'mouse';

const STORAGE_KEYS: Record<SensitivityKind, string> = {
  touch: 'lookSensitivityTouch',
  mouse: 'lookSensitivityMouse',
};

const current: Record<SensitivityKind, number | null> = { touch: null, mouse: null };

export function clampSensitivity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SENSITIVITY;
  const stepped = Math.round(value / SENSITIVITY_STEP) * SENSITIVITY_STEP;
  return Math.min(MAX_SENSITIVITY, Math.max(MIN_SENSITIVITY, Math.round(stepped * 100) / 100));
}

function load(kind: SensitivityKind): number {
  if (typeof window === 'undefined') return DEFAULT_SENSITIVITY;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS[kind]);
    if (raw === null) return DEFAULT_SENSITIVITY;
    return clampSensitivity(Number(raw));
  } catch {
    return DEFAULT_SENSITIVITY;
  }
}

export function getSensitivity(kind: SensitivityKind): number {
  if (current[kind] === null) current[kind] = load(kind);
  return current[kind] as number;
}

export function setSensitivity(kind: SensitivityKind, value: number): number {
  const v = clampSensitivity(value);
  current[kind] = v;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEYS[kind], String(v));
    } catch {
      // Storage blocked (private mode): the in-memory value still applies.
    }
  }
  return v;
}

export const getTouchSensitivity = () => getSensitivity('touch');
export const getMouseSensitivity = () => getSensitivity('mouse');
