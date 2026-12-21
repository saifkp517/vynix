import { useState, useEffect, useRef } from "react";

type FeedItem = { id: number; name: string; streak: number };

// One AudioContext for the whole feed. Creating a new one per beep (as this
// used to) is slow, leaks contexts and stalls the main thread on phones.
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

export function beep(frequency: number, duration: number, delay = 0, type: OscillatorType = "square") {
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

function playKillSound(streak: number) {
  const notes = Math.min(streak, 4) + 1;
  for (let i = 0; i < notes; i++) beep(500 + i * 120, 0.08, i * 0.06);
}

function label(streak: number): string {
  switch (streak) {
    case 1: return "Kill";
    case 2: return "Double kill";
    case 3: return "Triple kill";
    case 4: return "Quad kill";
    case 5: return "Penta kill";
    default: return `${streak} kill streak`;
  }
}

function accent(streak: number): string {
  if (streak >= 5) return "text-fuchsia-300";
  if (streak >= 3) return "text-orange-300";
  if (streak === 2) return "text-yellow-200";
  return "text-emerald-300";
}

/** Small, subtle confirmation of the local player's kills. CSS-only fade,
 *  no springs, gradients or big shadows, so it costs almost nothing per frame. */
export function KillFeedRenderer({
  subscribe,
}: {
  subscribe: (cb: (data: FeedItem[]) => void) => void;
}) {
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const lastSoundId = useRef<number | null>(null);

  useEffect(() => {
    subscribe(setFeed);
  }, [subscribe]);

  useEffect(() => {
    const latest = feed[feed.length - 1];
    if (latest && latest.id !== lastSoundId.current) {
      lastSoundId.current = latest.id;
      playKillSound(latest.streak);
    }
  }, [feed]);

  return (
    <div className="fixed top-[30%] left-1/2 -translate-x-1/2 z-40 flex flex-col items-center gap-1 pointer-events-none">
      {feed.slice(-2).map((item) => (
        <div
          key={item.id}
          className="animate-in fade-in-0 duration-200 rounded-md bg-black/45 px-3 py-1 text-xs sm:text-sm font-semibold text-white/90 whitespace-nowrap"
        >
          <span className={accent(item.streak)}>{label(item.streak)}</span>
          <span className="text-white/50"> · </span>
          {item.name}
        </div>
      ))}
    </div>
  );
}
