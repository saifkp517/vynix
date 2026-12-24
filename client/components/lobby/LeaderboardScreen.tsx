"use client";

// The best lives of the day in public arenas (shared/leaderboard.ts), and the
// line on the home screen that leads here.

import { Trophy } from "lucide-react";

import { Screen } from "@/components/menu/Frame";
import { Segmented } from "@/components/menu/Segmented";
import { PANEL, PRIMARY, RING, SECONDARY, SMALL } from "@/components/menu/theme";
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
      className={`mx-auto mt-2 flex min-h-11 max-w-full shrink-0 items-center gap-2 rounded-xl border border-white/10 bg-black/40 px-4 text-[13px] text-neutral-300 backdrop-blur-md transition-colors hover:bg-white/10 hover:text-white short:mt-1 ${RING}`}
    >
      <Trophy aria-hidden className="h-4 w-4 shrink-0 text-amber-300" />
      <span className="truncate">
        {first ? (
          <>Best today: {first.name} <b className="font-semibold tabular-nums text-white">{first.score}</b></>
        ) : (
          "Today’s leaderboard"
        )}
      </span>
      {board?.you && (
        <span className="shrink-0 border-l border-white/15 pl-2">
          Your best <b className="font-semibold tabular-nums text-white">{board.you.allTime}</b>
        </span>
      )}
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
          <Segmented label="Mode" name="board-mode" value={mode} options={MODES} onChange={setMode} className="w-full sm:w-48" />
          {!account && (
            <button type="button" onClick={onLogIn} data-opens="account" className={SECONDARY}>
              Log in
            </button>
          )}
          <button type="button" onClick={onPlay} className={`${PRIMARY} flex-1 sm:w-72 sm:flex-none`}>
            Play
          </button>
        </>
      }
    >
      <section className={`${PANEL} m-auto flex w-full max-w-md flex-col p-4 short:p-2.5`}>
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-display text-lg font-medium">Best lives today</h2>
          {board && <p className="text-xs text-neutral-400">Starts over at {timeOf(board.endsAt)}</p>}
        </div>
        {board ? (
          <Board board={board} guest={!account} />
        ) : failed ? (
          <div className="flex flex-col items-center gap-3 py-8 text-sm text-neutral-200">
            <span role="alert">Can’t load the leaderboard.</span>
            <button type="button" onClick={retry} className={SMALL}>Try again</button>
          </div>
        ) : (
          <p role="status" className="py-8 text-center text-sm text-neutral-300">Loading…</p>
        )}
      </section>
    </Screen>
  );
}

const timeOf = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function Board({ board: { top, yesterday, you }, guest }: { board: Leaderboard; guest: boolean }) {
  const mine = you?.today;
  return (
    <>
      {yesterday && (
        <p className="mt-1 truncate text-xs text-neutral-300">
          Yesterday’s winner: <b className="font-semibold text-amber-300">{yesterday.name}</b> with {yesterday.score}
        </p>
      )}
      {top.length ? (
        <ol
          tabIndex={0}
          aria-label="Best lives today"
          className="mt-3 max-h-[42vh] divide-y divide-white/[0.06] overflow-y-auto rounded text-sm tabular-nums short:mt-1.5 short:max-h-28"
        >
          {top.map((e) => <Row key={e.rank} entry={e} mine={e.rank === mine?.rank} />)}
        </ol>
      ) : (
        <p className="py-8 text-center text-sm text-neutral-300 short:py-4">Nobody yet today. The first place is free.</p>
      )}
      {mine && mine.rank > LEADERBOARD_SIZE && (
        <ol className="border-t border-white/15 text-sm tabular-nums" aria-label="Your place">
          <Row entry={mine} mine />
        </ol>
      )}
      <p className="mt-3 text-xs text-neutral-400 short:mt-1.5">
        {you
          ? <>Your all-time best life: <b className="font-semibold tabular-nums text-white">{you.allTime}</b></>
          : guest && "Log in to appear here."}
        {" "}Only public arenas count.
      </p>
    </>
  );
}

function Row({ entry: { rank, name, score, kills }, mine }: { entry: LeaderboardEntry; mine: boolean }) {
  return (
    <li className={`flex items-baseline gap-3 px-1.5 py-1.5 ${mine ? "bg-emerald-400/10 text-emerald-200" : ""}`}>
      <span className={`w-6 shrink-0 text-right ${rank === 1 ? "text-amber-300" : "text-neutral-400"}`}>{rank}</span>
      <span className="min-w-0 flex-1 truncate">{name}{mine && <span className="sr-only"> (you)</span>}</span>
      <span className="shrink-0 text-xs text-neutral-400">{kills} {kills === 1 ? "kill" : "kills"}</span>
      <span className="w-14 shrink-0 text-right font-semibold">{score}</span>
    </li>
  );
}
