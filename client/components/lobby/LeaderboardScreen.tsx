"use client";

// The best lives of the day in public arenas (shared/leaderboard.ts), and the
// line on the home screen that leads here.

import { Trophy } from "lucide-react";

import { Screen } from "@/components/menu/Frame";
import { Button, Panel, Scoreboard, SegmentedControl, Spinner, type ScoreboardPlayer } from "@/components/ui";
import { useAccountStore } from "@/hooks/useAccountStore";
import { useLeaderboard } from "@/hooks/useLeaderboard";
import { usePlayerStore } from "@/hooks/usePlayerStore";
import { LEADERBOARD_SIZE, type Leaderboard, type LeaderboardEntry } from "../../../shared/leaderboard";

const MODES = [
  { value: "ffa", label: "Free for all" },
  { value: "teams", label: "Teams" },
] as const;

/** Today's first place, and what is yours. Says nothing until the server has answered. */
export function BestToday({ mode, onOpen }: { mode: "ffa" | "teams"; onOpen: () => void }) {
  const { board } = useLeaderboard(mode);
  const first = board?.top[0];
  return (
    <button
      type="button"
      onClick={onOpen}
      data-opens="leaderboard"
      className="flex min-h-11 min-w-0 max-w-full cursor-pointer items-center gap-2 rounded-moon px-3 text-[13px] text-moon-haze moon-shadow moon-focus hover:text-moon-white"
    >
      <Trophy aria-hidden strokeWidth={1.5} className="size-4 shrink-0" />
      <span className="min-w-0 text-left leading-snug">
        {first ? (
          <span className="flex gap-1">
            <span className="truncate">Best today: {first.name}</span>
            <span className="shrink-0 font-game text-moon-ember tabular-nums">{first.score}</span>
          </span>
        ) : (
          "Today’s leaderboard"
        )}
        {board?.you && (
          <span className="block">
            Your best <span className="text-moon-white tabular-nums">{board.you.allTime}</span>
          </span>
        )}
      </span>
    </button>
  );
}

export function LeaderboardScreen({ onPlay, onLogIn }: { onPlay: () => void; onLogIn: () => void }) {
  const mode = usePlayerStore((s) => s.mode);
  const setMode = usePlayerStore((s) => s.setMode);
  const account = useAccountStore((s) => s.account);
  const { board, failed, retry } = useLeaderboard(mode);

  return (
    <Screen
      title="Today’s leaderboard"
      bar={
        <>
          <SegmentedControl hideLabel label="Mode" value={mode} options={MODES} onChange={setMode} className="w-full" />
          {!account && <Button variant="secondary" onClick={onLogIn} data-opens="account">Log in</Button>}
          <Button onClick={onPlay} className="flex-1">Play</Button>
        </>
      }
    >
      <Panel
        title="Best lives today"
        actions={board && <span className="shrink-0 text-xs text-moon-mute">Starts over at {timeOf(board.endsAt)}</span>}
        className="w-full max-w-md p-5 landscape:max-w-sm short:p-3"
      >
        {board ? (
          <Board board={board} guest={!account} />
        ) : failed ? (
          <div className="flex flex-col items-center gap-3 py-6">
            <span role="alert">Can’t load the leaderboard.</span>
            <Button size="sm" variant="secondary" onClick={retry}>Try again</Button>
          </div>
        ) : (
          <Spinner label="Loading…" className="mx-auto my-6" />
        )}
      </Panel>
    </Screen>
  );
}

const timeOf = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function Board({ board: { top, yesterday, you }, guest }: { board: Leaderboard; guest: boolean }) {
  const mine = you?.today;
  const row = (e: LeaderboardEntry): ScoreboardPlayer => ({ id: e.rank, ...e, isYou: e.rank === mine?.rank });
  return (
    <>
      {yesterday && (
        <p className="truncate text-xs text-moon-mute">
          Yesterday’s winner: <span className="text-moon-white">{yesterday.name}</span> with {yesterday.score}
        </p>
      )}
      {top.length ? (
        <div tabIndex={0} role="region" aria-label="Best lives today" className="mt-1 max-h-[42vh] overflow-y-auto rounded-moon moon-focus moon-scroll short:max-h-28">
          <Scoreboard players={top.map(row)} caption="Best lives today" />
        </div>
      ) : (
        <p className="py-8 text-center text-moon-mute short:py-4">Nobody yet today. The first place is free.</p>
      )}
      {mine && mine.rank > LEADERBOARD_SIZE && (
        <p className="mt-2 text-xs">You are in place {mine.rank} with {mine.score}.</p>
      )}
      <p className="mt-3 text-xs text-moon-mute short:mt-1.5">
        {you
          ? <>Your all-time best life: <span className="text-moon-white tabular-nums">{you.allTime}</span>.</>
          : guest && "Log in to appear here."}
        {" "}Only public arenas count.
      </p>
    </>
  );
}
