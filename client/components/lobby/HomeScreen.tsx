"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { GraduationCap, X } from "lucide-react";

import { COLUMN, EDGES, FOOT } from "@/components/menu/Frame";
import { Button, Notice, SegmentedControl, Spinner } from "@/components/ui";
import { usePlayerStore } from "@/hooks/usePlayerStore";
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
  const router = useRouter();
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
  const showOffer = offerTutorial && !runToReturnTo;
  const playTutorial = () => {
    onPlayTutorial();
    router.push("/tutorial");
  };

  return (
    // The ball stands to the right (above, on an upright phone), so everything to press is on the left.
    <section aria-label="Play" className={`flex min-h-0 flex-1 flex-col justify-end ${EDGES} ${FOOT}`}>
      <div className={`pointer-events-auto flex flex-col gap-2.5 short:gap-2 ${COLUMN}`}>
        {error && <Notice tone="error">{error}</Notice>}
        {returnHint}
        {showOffer && !searching && (
          // One row on an upright phone, to leave the ball in view.
          <section aria-label="Tutorial" className="relative rounded-moon border border-moon-ember bg-moon-night/85 p-4 short:p-2.5 portrait:max-sm:flex portrait:max-sm:items-center portrait:max-sm:gap-3 portrait:max-sm:py-2 portrait:max-sm:pr-12">
            <h2 className="pr-9 font-game text-xl leading-tight short:text-lg portrait:max-sm:shrink-0 portrait:max-sm:pr-0 portrait:max-sm:text-lg">New here?</h2>
            <p className="mt-1 pr-9 text-sm text-moon-haze short:mt-0 short:text-xs portrait:max-sm:sr-only">Learn to move, shoot, shield and slam first.</p>
            <Button
              variant="secondary"
              onClick={playTutorial}
              className="mt-3 w-full border-moon-ember font-game text-lg text-moon-ember enabled:hover:border-moon-ember enabled:hover:bg-moon-ember/15 short:mt-1.5 portrait:max-sm:mt-0 portrait:max-sm:min-w-0 portrait:max-sm:flex-1 portrait:max-sm:px-2 portrait:max-sm:whitespace-nowrap"
            >
              <GraduationCap aria-hidden strokeWidth={1.75} className="size-5 shrink-0 max-[359px]:hidden" />
              Play tutorial
            </Button>
            <button type="button" aria-label="Dismiss" onClick={onDismissTutorial} className="absolute top-0.5 right-0.5 portrait:max-sm:top-2 flex size-11 cursor-pointer items-center justify-center rounded-moon text-moon-mute moon-focus hover:text-moon-white">
              <X aria-hidden strokeWidth={1.5} className="size-4" />
            </button>
          </section>
        )}
        <SegmentedControl hideLabel label="Mode" value={mode} options={MODES} onChange={setMode} disabled={searching} />
        {searching ? (
          <Button size="lg" onClick={onCancel} aria-label={`${status} Cancel search`} className="text-xl short:text-lg">
            <Spinner label={status} className="font-game text-xl text-inherit [text-shadow:none]! short:text-lg" />
          </Button>
        ) : (
          <Button size="lg" onClick={onFindMatch}>Find match</Button>
        )}
        {/* With the offer up, the tutorial has its button there; without it, here. Same rows while searching, so nothing moves. */}
        <div className={showOffer ? "flex items-center justify-between gap-2" : "contents"}>
          {searching ? (
            <Button variant="secondary" onClick={onCancel}>Cancel</Button>
          ) : (
            <div className="flex shrink-0 gap-2.5 short:gap-2">
              <Button variant="secondary" onClick={onPrivateMatch} data-opens="private" className="flex-1 whitespace-nowrap max-[359px]:px-3">Private match</Button>
              {!showOffer && <Button variant="secondary" onClick={playTutorial} className="flex-1">Tutorial</Button>}
            </div>
          )}
          <BestToday mode={mode} onOpen={onLeaderboard} />
        </div>
      </div>
    </section>
  );
}
