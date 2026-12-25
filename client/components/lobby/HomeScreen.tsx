"use client";

import Link from "next/link";
import { Swords, X } from "lucide-react";

import { Screen } from "@/components/menu/Frame";
import { Button, Notice, SegmentedControl, Spinner } from "@/components/ui";
import { usePlayerStore } from "@/hooks/usePlayerStore";
import { CharacterStage } from "./CharacterStage";
import { BestToday } from "./LeaderboardScreen";

const MODES = [
  { value: "ffa", label: "Free for all" },
  { value: "teams", label: "Teams" },
] as const;

const LINK = "relative rounded-moon font-medium underline underline-offset-4 moon-focus before:absolute before:-inset-3";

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
    <Notice>
      Your run is still going.{" "}
      <Link href={`/forest/${runToReturnTo}`} onClick={onReturn} className={LINK}>
        Return
      </Link>
    </Notice>
  );
  const hint = returnHint || (offerTutorial && !searching && (
    <Notice className="items-center py-0 pr-0">
      <span className="flex items-center">
        New here?
        <Link href="/tutorial" onClick={onPlayTutorial} className={`${LINK} ml-1.5`}>
          Play tutorial
        </Link>
        <button type="button" aria-label="Dismiss" onClick={onDismissTutorial} className="ml-1 flex size-11 cursor-pointer items-center justify-center rounded-moon text-moon-mute moon-focus hover:text-moon-white">
          <X aria-hidden strokeWidth={1.5} className="size-4" />
        </button>
      </span>
    </Notice>
  ));

  return (
    <Screen
      title="Play"
      notice={
        error || hint ? (
          <>
            {error && <Notice tone="error">{error}</Notice>}
            {hint}
          </>
        ) : null
      }
      bar={
        <>
          <SegmentedControl hideLabel label="Mode" value={mode} options={MODES} onChange={setMode} disabled={searching} className="w-full sm:w-56" />
          <Button
            onClick={searching ? onCancel : onFindMatch}
            aria-label={searching ? `${status} Cancel search` : undefined}
            variant={searching ? "secondary" : "primary"}
            className="flex-1 sm:w-72 sm:flex-none sm:short:w-56"
          >
            {searching ? <Spinner label={status} /> : <><Swords aria-hidden strokeWidth={1.5} className="size-4" />Find match</>}
          </Button>
          {searching ? (
            <Button variant="secondary" onClick={onCancel}>Cancel</Button>
          ) : (
            <Button variant="secondary" onClick={onPrivateMatch} data-opens="private">Private match</Button>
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
