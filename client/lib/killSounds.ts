// The beeps that confirm our own kills, and the bell for how one was made.

// One AudioContext for all of them. Creating a new one per beep is slow, leaks
// contexts and stalls the main thread on phones.
let sharedAudio: AudioContext | null = null;
function audio(): AudioContext | null {
  try {
    if (!sharedAudio) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      sharedAudio = new Ctx();
    }
    return sharedAudio;
  } catch {
    return null;
  }
}

function beep(frequency: number, duration: number, delay = 0, type: OscillatorType = "square") {
  const ctx = audio();
  if (!ctx) return;
  const t = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.frequency.value = frequency;
  osc.type = type;
  gain.gain.setValueAtTime(0.15, t);
  gain.gain.exponentialRampToValueAtTime(0.01, t + duration);
  osc.start(t);
  osc.stop(t + duration);
}

/** More notes the longer the streak. */
export function playKillSound(streak: number) {
  const notes = Math.min(streak, 4) + 1;
  for (let i = 0; i < notes; i++) beep(500 + i * 120, 0.08, i * 0.06);
}

/** A bell after the kill sound, higher the more points the kill's style earned. */
export function playStyleSound(points: number) {
  beep(780 + points * 6.4, 0.35, 0.3, "sine");
}
