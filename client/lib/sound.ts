import { Howl } from 'howler';

export const SOUND_PATHS = {
  // Placeholders until dedicated fireball sounds exist: the old gunshot, played
  // low and slow, stands in for the cast, and the explosion clip is reused.
  cast: '/sounds/gunshot.mp3',
  explosion: '/sounds/explosion.mp3',
  walk: '/sounds/walk.mp3',
  hitWood: '/sounds/hitwood.mp3',
  breeze: '/sounds/breeze.mp3',
} as const;

export type SoundName = keyof typeof SOUND_PATHS;

const cache = new Map<SoundName, Howl>();

function getHowl(name: SoundName, loop = false): Howl {
  let howl = cache.get(name);
  if (!howl) {
    howl = new Howl({ src: [SOUND_PATHS[name]], loop });
    cache.set(name, howl);
  }
  return howl;
}

export function playSound(name: SoundName, opts: { volume?: number; rate?: number } = {}) {
  const howl = getHowl(name);
  const id = howl.play();
  if (opts.volume !== undefined) howl.volume(opts.volume, id);
  if (opts.rate !== undefined) howl.rate(opts.rate, id);
  return id;
}

// For sounds that loop and are started/stopped/tuned over time (walk, ambience)
// rather than fired once, callers need the Howl instance itself.
export function getLoopingSound(name: SoundName): Howl {
  return getHowl(name, true);
}

// Stops every cached local sound (one-shots and loops alike) — call this on
// game-over or any other hard-reset so nothing keeps playing into a state
// that no longer owns it (e.g. after routing away from the game).
export function stopAllSounds() {
  cache.forEach((howl) => howl.stop());
}

// ── Synthesised cues (no sound file needed) ──────────────────────────────────

let synthCtx: AudioContext | null = null;
function synth(): AudioContext | null {
  try {
    if (!synthCtx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      synthCtx = new Ctx();
    }
    if (synthCtx.state === 'suspended') void synthCtx.resume();
    return synthCtx;
  } catch {
    return null;
  }
}

function sweep(from: number, to: number, duration: number, delay: number, type: OscillatorType, volume: number) {
  const ctx = synth();
  if (!ctx) return;
  const t = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, t);
  osc.frequency.exponentialRampToValueAtTime(to, t + duration);
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t);
  osc.stop(t + duration);
}

/** A trap went off. 'victim': a harsh falling zap for the stunned player; 'owner': a bright two-note ping. */
export function playTrapSound(kind: 'victim' | 'owner') {
  if (kind === 'victim') {
    sweep(900, 90, 0.4, 0, 'sawtooth', 0.22);
    sweep(140, 60, 0.3, 0.02, 'square', 0.15);
  } else {
    sweep(660, 660, 0.12, 0, 'triangle', 0.2);
    sweep(990, 990, 0.2, 0.1, 'triangle', 0.2);
  }
}
