// Our own latest kill, with its sound. How long it stays is useArenaStage's.
import { useEffect, useRef, useState } from "react";

import { KillMessage } from "@/components/ui";
import type { KillToast as Kill } from "@/hooks/useArenaStage";
import { playKillSound } from "@/lib/killSounds";

function streakText(streak: number): string | undefined {
  if (streak < 2) return undefined;
  return ["Double kill", "Triple kill", "Quad kill", "Penta kill"][streak - 2] ?? `${streak} kill streak`;
}

export function KillToast({ subscribe }: { subscribe: (cb: (kills: Kill[]) => void) => void }) {
  const [kills, setKills] = useState<Kill[]>([]);
  const lastSoundId = useRef<number | null>(null);
  const latest = kills[kills.length - 1];

  useEffect(() => {
    subscribe(setKills);
  }, [subscribe]);

  useEffect(() => {
    if (!latest || latest.id === lastSoundId.current) return;
    lastSoundId.current = latest.id;
    playKillSound(latest.streak);
  }, [latest]);

  if (!latest) return null;
  return (
    <div className="pointer-events-none fixed top-[28%] left-1/2 z-40 max-w-[min(20rem,60vw)] -translate-x-1/2">
      <KillMessage key={latest.id} victim={latest.name} method={latest.method} streak={streakText(latest.streak)} />
    </div>
  );
}
