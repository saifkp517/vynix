"use client";

import Link from "next/link";
import { Loader2, Swords, X } from "lucide-react";

import { ErrorNote, Screen } from "@/components/menu/Frame";
import { Segmented } from "@/components/menu/Segmented";
import { PRIMARY, RING, SECONDARY } from "@/components/menu/theme";
import { usePlayerStore } from "@/hooks/usePlayerStore";
import { CharacterStage } from "./CharacterStage";
import { BestToday } from "./LeaderboardScreen";

const MODES = [
  { value: "ffa", label: "Free for all" },
  { value: "teams", label: "Teams" },
] as const;

export function HomeScreen({
  searching,
  status,
  error,
  runToReturnTo,
  onReturn,
  offerTutorial,
  onPlayTutorial,
  onDismissTutorial,
  onFindMatch,
  onCancel,
  onPrivateMatch,
  onLeaderboard,
}: {
  searching: boolean;
  status: string;
  error: string | null;
  /** Room number of an arena they can carry on in. */
  runToReturnTo: string | null;
  onReturn: () => void;
  /** A first visit. */
  offerTutorial: boolean;
  onPlayTutorial: () => void;
  onDismissTutorial: () => void;
  onFindMatch: () => void;
  onCancel: () => void;
  onPrivateMatch: () => void;
  onLeaderboard: () => void;
}) {
  const mode = usePlayerStore((s) => s.mode);
  const setMode = usePlayerStore((s) => s.setMode);

  const returnHint = runToReturnTo && !searching && (
    <div className="flex items-center gap-1 rounded-xl border border-emerald-400/50 bg-black/70 pl-3 text-xs text-neutral-200">
      <span>Your run is still going.</span>
      <Link href={`/forest/${runToReturnTo}`} onClick={onReturn} className={`flex min-h-11 items-center rounded-lg px-3 font-semibold text-white underline underline-offset-4 ${RING}`}>
        Return
      </Link>
    </div>
  );
  const hint = returnHint || (offerTutorial && !searching && (
    <div className="flex items-center gap-1 rounded-xl border border-white/15 bg-black/70 pl-3 text-xs text-neutral-200">
      <span>New here?</span>
      <Link href="/tutorial" onClick={onPlayTutorial} className={`flex min-h-11 items-center rounded-lg px-2 font-semibold text-white underline underline-offset-4 ${RING}`}>
        Play tutorial
      </Link>
      <button type="button" aria-label="Dismiss" onClick={onDismissTutorial} className={`flex h-11 w-11 items-center justify-center rounded-lg text-neutral-400 hover:text-white ${RING}`}>
        <X aria-hidden className="h-3.5 w-3.5" />
      </button>
    </div>
  ));

  return (
    <Screen
      title="Play"
      notice={
        error || hint ? (
          <>
            <ErrorNote>{error}</ErrorNote>
            {hint}
          </>
        ) : null
      }
      bar={
        <>
          <Segmented label="Mode" name="mode" value={mode} options={MODES} onChange={setMode} disabled={searching} className="w-full sm:w-48" />
          <button
            type="button"
            onClick={searching ? onCancel : onFindMatch}
            aria-label={searching ? `${status} Cancel search` : undefined}
            className={`${PRIMARY} flex-1 sm:w-80 sm:flex-none sm:short:w-64`}
          >
            {searching ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Swords aria-hidden className="h-4 w-4" />}
            <span aria-live="polite">{searching ? status : "Find Match"}</span>
          </button>
          {searching ? (
            <button type="button" onClick={onCancel} className={SECONDARY}>
              Cancel
            </button>
          ) : (
            <button type="button" onClick={onPrivateMatch} data-opens="private" className={`${SECONDARY} !border-emerald-400/50`}>
              Private Match
            </button>
          )}
        </>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1">
          <CharacterStage />
        </div>
        <BestToday mode={mode} onOpen={onLeaderboard} />
      </div>
    </Screen>
  );
}
