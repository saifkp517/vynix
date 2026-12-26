// Blasts, slams, casts, hit ticks, shield blocks and the potion chime. Unlike lib/sound.ts these go through Web
// Audio directly: each is a clip played a little differently every time, with a
// synthesised thump under the heavy ones, and duller the farther away it is.
// Everything ends in Howler's master gain, so its mute and volume cover it.
import { Howler } from 'howler';
import type { PotionType } from '../../shared/potions';

const CLIPS = {
  blast: '/sounds/explosion.mp3',
  // The old gunshot, played low and slow, until there is a real cast sound.
  shot: '/sounds/gunshot.mp3',
} as const;
type Clip = keyof typeof CLIPS;

/** Full volume and brightness inside this distance, silent past the other. */
const NEAR = 15;
const FAR = 120;
/** Highest frequency let through, close by and at the edge of hearing. */
const BRIGHT_HZ = 18000;
const MUFFLED_HZ = 450;
/** Highest frequency let through just after our shield takes a blast, and for how long. */
const BLOCKED_HZ = 380;
const BLOCKED_S = 0.35;
/** Volume of the whole mix, after the compressor. */
const LEVEL = 0.75;
/** Clips and thumps playing at once. One more cuts the oldest short. */
const MAX_VOICES = 20;
/** One blast can hurt several players: they share a hit sound. */
const TICK_GAP_MS = 60;

const buffers = new Map<Clip, AudioBuffer>();
const voices: AudioScheduledSourceNode[] = [];
let bus: DynamicsCompressorNode | null = null;
/** Every clip passes through this; wide open except behind a shield that just blocked. */
let shieldFilter: BiquadFilterNode | null = null;
let loading = false;

/** The mix all of it plays into; null where there is no Web Audio. */
function output(): DynamicsCompressorNode | null {
  if (bus) return bus;
  Howler.volume(); // makes Howler create its context
  if (!Howler.usingWebAudio || !Howler.ctx) return null;
  // Ten blasts at once must not clip, with the ambience playing underneath.
  bus = Howler.ctx.createDynamicsCompressor();
  const level = Howler.ctx.createGain();
  level.gain.value = LEVEL;
  bus.connect(level).connect(Howler.masterGain);
  shieldFilter = Howler.ctx.createBiquadFilter();
  shieldFilter.type = 'lowpass';
  shieldFilter.frequency.value = BRIGHT_HZ;
  shieldFilter.connect(bus);
  return bus;
}

/** Fetches the clips ahead of the first shot. */
export function loadCombatSounds() {
  if (loading || !output()) return;
  loading = true;
  for (const clip of Object.keys(CLIPS) as Clip[]) {
    fetch(CLIPS[clip])
      .then((response) => response.arrayBuffer())
      .then((data) => Howler.ctx.decodeAudioData(data))
      .then((buffer) => buffers.set(clip, buffer))
      .catch((error) => {
        loading = false; // the next match tries again
        console.error(`[audio] could not load ${CLIPS[clip]}`, error);
      });
  }
}

export function stopCombatSounds() {
  for (const voice of voices) voice.stop();
  voices.length = 0;
}

const between = (low: number, high: number) => low + Math.random() * (high - low);
const nearness = (distance: number) => 1 - Math.min(1, Math.max(0, (distance - NEAR) / (FAR - NEAR)));
const cutoffAt = (distance: number) => MUFFLED_HZ * (BRIGHT_HZ / MUFFLED_HZ) ** nearness(distance);

function start(source: AudioScheduledSourceNode, delay = 0, seconds?: number) {
  const { ctx } = Howler;
  if (ctx.state === 'suspended') void ctx.resume();
  if (voices.length >= MAX_VOICES) voices.shift()?.stop();
  voices.push(source);
  source.onended = () => {
    source.disconnect();
    const at = voices.indexOf(source);
    if (at !== -1) voices.splice(at, 1);
  };
  source.start(ctx.currentTime + delay);
  if (seconds !== undefined) source.stop(ctx.currentTime + delay + seconds);
}

function playClip(clip: Clip, volume: number, rate: number, cutoff: number) {
  const buffer = buffers.get(clip);
  const out = output();
  if (!buffer || !out || !shieldFilter || volume < 0.02) return;
  const { ctx } = Howler;
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = rate;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = Math.min(cutoff, ctx.sampleRate / 2);
  const gain = ctx.createGain();
  gain.gain.value = volume;
  source.connect(filter).connect(gain).connect(shieldFilter);
  start(source);
}

/** A note sliding from one pitch to another while it dies away. */
function playTone(type: OscillatorType, fromHz: number, toHz: number, seconds: number, volume: number, delay = 0) {
  const out = output();
  if (!out || volume < 0.02) return;
  const { ctx } = Howler;
  const now = ctx.currentTime + delay;
  const tone = ctx.createOscillator();
  tone.type = type;
  tone.frequency.setValueAtTime(fromHz, now);
  tone.frequency.exponentialRampToValueAtTime(toHz, now + seconds);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.exponentialRampToValueAtTime(volume, now + 0.006); // no click at the start
  gain.gain.exponentialRampToValueAtTime(0.001, now + seconds);
  tone.connect(gain).connect(out);
  start(tone, delay, seconds);
}

/** `size` is the blast's radius multiplier: bigger ones are deeper. */
export function playBlast(distance: number, size = 1) {
  const volume = nearness(distance);
  const pitch = between(0.85, 1.1) / Math.sqrt(size);
  playClip('blast', volume, pitch, cutoffAt(distance));
  playTone('sine', 95 * pitch, 32, 0.45, volume * 0.8);
}

/** Pitches of a struck slab of metal, and of the crystal inside it: no note, on purpose. */
const CLANG_HZ = [196, 317, 523, 811];
const RING_HZ = [2637, 4120];

/** A slam is earth, not fire: rumble and thud, none of the blast's crackle, under a clang of metal. */
export function playSlam(distance: number, power = 1) {
  const volume = nearness(distance);
  const pitch = between(0.9, 1.1) / Math.sqrt(power);
  playClip('blast', volume, 0.55 * pitch, Math.min(500, cutoffAt(distance)));
  playClip('shot', volume * 0.6, 0.4 * pitch, Math.min(1400, cutoffAt(distance)));
  playTone('sine', 70 * pitch, 26, 0.6, volume);
  CLANG_HZ.forEach((hz, i) => playTone('triangle', hz * pitch, hz * pitch * 0.985, 0.75 - 0.13 * i, 0.34 * volume * 0.8 ** i));
  // The high ring is lost with distance first.
  for (const hz of RING_HZ) playTone('sine', hz * pitch, hz * pitch, 0.9, 0.07 * volume ** 3, 0.03);
}

export function playCast(distance = 0) {
  playClip('shot', 0.5 * nearness(distance), between(0.63, 0.78), cutoffAt(distance));
}

/**
 * Our shield took a blast: a dull thud, and the blast itself goes muffled, as if
 * heard from behind the shield. Works whichever of the two arrives first.
 */
export function playBlock() {
  if (!output() || !shieldFilter) return;
  const now = Howler.ctx.currentTime;
  const { frequency } = shieldFilter;
  frequency.cancelScheduledValues(now);
  frequency.setValueAtTime(BLOCKED_HZ, now);
  frequency.setValueAtTime(BLOCKED_HZ, now + BLOCKED_S);
  frequency.exponentialRampToValueAtTime(BRIGHT_HZ, now + BLOCKED_S * 2);
  playClip('shot', 0.8, between(0.3, 0.36), BLOCKED_HZ); // low, with no ring to it
  playTone('sine', between(115, 130), 42, 0.28, 0.85);
}

/** Damage from which a hit gets the next bigger sound; under the first it is a plain tick. */
const HIT_TIERS = [30, 70, 200];

let lastHit = -Infinity;
let lastTier = -1;

/**
 * Your shot landed: the more it hurt, the bigger the sound. A tick; two quick
 * notes; three with a punch (a direct hit); a boom with a bright run on top.
 * A kill adds its lower double knock.
 */
export function playHit(damage: number, killed: boolean) {
  const now = performance.now();
  const tier = HIT_TIERS.filter((from) => damage >= from).length;
  // Players hurt by the same blast share a sound, unless this one hurt more.
  const fresh = now - lastHit >= TICK_GAP_MS || tier > lastTier;
  if (fresh) {
    lastHit = now;
    lastTier = tier;
    if (tier === 0 && !killed) playTone('triangle', between(1750, 1950), 1300, 0.055, 0.3);
    if (tier === 1) {
      playTone('triangle', 1500, 1350, 0.06, 0.32);
      playTone('triangle', 2000, 1800, 0.09, 0.34, 0.045);
      playTone('sine', 190, 90, 0.09, 0.35);
    }
    if (tier === 2) {
      playTone('triangle', 1500, 1400, 0.06, 0.34);
      playTone('triangle', 2000, 1900, 0.07, 0.36, 0.045);
      playTone('triangle', 2500, 2350, 0.16, 0.4, 0.09);
      playTone('sine', 170, 52, 0.18, 0.7);
      playClip('shot', 0.3, 1.5, BRIGHT_HZ);
    }
    if (tier === 3) {
      playTone('sine', 150, 30, 0.5, 1);
      playClip('shot', 0.55, 1.1, BRIGHT_HZ);
      [1500, 2000, 2500, 3000].forEach((hz, i) => playTone('triangle', hz, hz * 0.97, 0.1 + 0.08 * i, 0.4, 0.045 * i));
    }
  }
  if (killed) {
    const delay = tier ? 0.12 : 0; // after the hit's own notes
    playTone('triangle', 1250, 620, 0.16, 0.45, delay);
    playTone('sine', 170, 48, 0.28, 0.7, delay);
  }
}

/** The chime's first note per potion, in Hz. */
const CHIME_HZ: Record<PotionType, number> = { poison: 523, heal: 587, speed: 659, invincible: 784 };

/** You took a potion: three bright notes going up, where hits and kills go down. */
export function playPickup(type: PotionType) {
  const root = CHIME_HZ[type];
  playTone('sine', root, root, 0.14, 0.35);
  playTone('sine', root * 1.5, root * 1.5, 0.16, 0.35, 0.07);
  playTone('sine', root * 2, root * 2, 0.35, 0.4, 0.14);
}
