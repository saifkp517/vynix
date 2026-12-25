"use client";

// Standings: the table (also used for a daily leaderboard), the in-match panel
// around it, and the end-of-match results. Rows are shown in the order given.
import { useId, type ReactNode } from "react";
import { Crown, Skull, X } from "lucide-react";

import { cn, LINE } from "./base";
import { Button } from "./menu";

export interface ScoreboardPlayer {
  id: string | number;
  name: string;
  score: number;
  /** Defaults to the row's position (within its team). Rank 1 is drawn in the accent. */
  rank?: number;
  /** 1 to 3; level 1 is not labelled. */
  level?: number;
  /** A column appears only if some player has a value for it. */
  kills?: number;
  assists?: number;
  deaths?: number;
  isDead?: boolean;
  isYou?: boolean;
  isKing?: boolean;
  /** Matches a `ScoreboardTeam.id`. */
  teamId?: string;
}

export interface ScoreboardTeam {
  id: string;
  name: string;
  /** A CSS colour. */
  color: string;
  score: number;
  isYours?: boolean;
}

export interface ScoreboardProps {
  players: ScoreboardPlayer[];
  /** Groups the players by `teamId`, in this order. A player with no matching team is not shown. */
  teams?: ScoreboardTeam[];
  /** Read out to screen readers. */
  caption?: string;
  className?: string;
}

// The less important columns drop as the table's own width shrinks.
const STATS = [
  { key: "kills", short: "K", long: "Kills", show: "" },
  { key: "assists", short: "A", long: "Assists", show: "hidden @min-[22rem]:table-cell" },
  { key: "deaths", short: "D", long: "Deaths", show: "hidden @min-[15rem]:table-cell" },
] as const;

const CELL = "border-y border-transparent border-b-moon-line px-1 py-[7px]";
const YOU = "border-y-moon-slate! bg-moon-white/5 first:rounded-l-moon first:border-l first:border-l-moon-slate last:rounded-r-moon last:border-r last:border-r-moon-slate";

export function Scoreboard({ players, teams, caption = "Scoreboard", className }: ScoreboardProps) {
  const stats = STATS.filter((s) => players.some((p) => p[s.key] !== undefined));
  const groups: { team?: ScoreboardTeam; rows: ScoreboardPlayer[] }[] = teams?.length
    ? teams.map((team) => ({ team, rows: players.filter((p) => p.teamId === team.id) }))
    : [{ rows: players }];

  const row = (p: ScoreboardPlayer, i: number) => {
    const rank = p.rank ?? i + 1;
    const first = rank === 1;
    const cell = cn(CELL, p.isYou && YOU);
    return (
      // The row above yours gives up its divider to your outline.
      <tr key={p.id} data-you={p.isYou || undefined} className="[&:has(+[data-you])>*]:border-b-transparent">
        <td className={cn(cell, "pl-2", first ? "text-moon-green" : "text-moon-mute")}>{rank}.</td>
        <th scope="row" className={cn(cell, "text-left font-normal")}>
          <span className={cn("flex min-w-0 items-center gap-1.5", p.isDead && "text-moon-mute")}>
            <span className="truncate" title={p.name}>
              {p.name}
            </span>
            {/* In a narrow table the outline says it, and the name gets the room. */}
            {p.isYou && <span className="sr-only shrink-0 text-moon-mute @min-[17rem]:not-sr-only">(You)</span>}
            {p.isKing && (
              <span className="shrink-0 text-moon-green">
                <Crown {...LINE} className="size-3.5" />
                <span className="sr-only">King</span>
              </span>
            )}
            {p.level !== undefined && p.level > 1 && <span className="shrink-0 text-xs text-moon-mute">Lv {p.level}</span>}
            {p.isDead && (
              <span className="shrink-0">
                <Skull {...LINE} className="size-3.5" />
                <span className="sr-only">Dead</span>
              </span>
            )}
          </span>
        </th>
        {stats.map((s) => (
          <td key={s.key} className={cn(cell, "text-right", s.show)}>
            {p[s.key] ?? 0}
          </td>
        ))}
        <td className={cn(cell, "pr-2 text-right", first && "text-moon-green")}>{p.score}</td>
      </tr>
    );
  };

  return (
    <div className={cn("@container w-full min-w-0 font-sans text-[13px] text-moon-white tabular-nums moon-shadow", className)}>
      <table className="w-full table-fixed border-separate border-spacing-0">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-left text-xs text-moon-mute">
          <tr>
            <th scope="col" className={cn(CELL, "w-10 pl-2 font-normal")}>
              Rank
            </th>
            <th scope="col" className={cn(CELL, "font-normal")}>
              Player
            </th>
            {stats.map((s) => (
              <th key={s.key} scope="col" className={cn(CELL, "w-8 text-right font-normal", s.show)}>
                <abbr title={s.long} className="no-underline">
                  {s.short}
                </abbr>
              </th>
            ))}
            <th scope="col" className={cn(CELL, "w-13 pr-2 text-right font-normal")}>
              Score
            </th>
          </tr>
        </thead>
        {groups.map(({ team, rows }) => (
          <tbody key={team?.id ?? "all"}>
            {team && (
              // One cell per column (no colSpan), so hidden columns stay hidden.
              <tr className="font-medium">
                <th scope="rowgroup" colSpan={2} className={cn(CELL, "pt-3 pl-2 text-left font-medium")} style={{ color: team.color }}>
                  {team.name}
                  {team.isYours && <span className="ml-2 text-xs font-normal text-moon-mute">Your team</span>}
                </th>
                {stats.map((s) => (
                  <td key={s.key} className={cn(CELL, s.show)} />
                ))}
                <td className={cn(CELL, "pt-3 pr-2 text-right")} style={{ color: team.color }}>
                  {team.score}
                </td>
              </tr>
            )}
            {rows.map(row)}
          </tbody>
        ))}
      </table>
    </div>
  );
}

export interface ScoreboardPanelProps {
  title?: string;
  /** Usually the number of players. */
  count?: number;
  /** Shows a close button. */
  onClose?: () => void;
  /** A `Scoreboard`. */
  children: ReactNode;
  className?: string;
}

/** The in-match scoreboard's frame: give it a max height and the rows scroll. */
export function ScoreboardPanel({ title = "Scoreboard", count, onClose, children, className }: ScoreboardPanelProps) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className={cn("flex max-h-full w-full max-w-md flex-col rounded-moon bg-moon-night/80 p-3 font-sans text-moon-white", className)}>
      <header className="flex min-h-11 shrink-0 items-center justify-between gap-2 pl-2">
        <h2 id={titleId} className="truncate text-sm font-medium">
          {title}
          {count !== undefined && <span className="ml-2 font-normal text-moon-mute tabular-nums">{count}</span>}
        </h2>
        {onClose && (
          <button type="button" aria-label={`Close ${title.toLowerCase()}`} onClick={onClose} className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-moon text-moon-mute moon-focus hover:text-moon-white">
            <X {...LINE} className="size-4" />
          </button>
        )}
      </header>
      <div tabIndex={0} role="region" aria-label={`${title} rows`} className="min-h-0 overflow-y-auto rounded-moon moon-focus moon-scroll">
        {children}
      </div>
    </section>
  );
}

export interface PodiumPlayer {
  id: string | number;
  name: string;
  score: number;
  /** Defaults to its position in `top`. */
  rank?: number;
  isYou?: boolean;
}

export interface MatchResultsProps {
  title?: string;
  /** Where the local player finished. */
  placing?: { rank: number; of: number };
  /** Best first; only three are shown. */
  top: PodiumPlayer[];
  /** The full table, under the top three. */
  standings?: Pick<ScoreboardProps, "players" | "teams">;
  onPlayAgain?: () => void;
  onExit?: () => void;
  className?: string;
}

function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens > 10 && tens < 14 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix}`;
}

export function MatchResults({ title = "Match over", placing, top, standings, onPlayAgain, onExit, className }: MatchResultsProps) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className={cn("flex max-h-full w-full max-w-md animate-moon-in flex-col gap-3 rounded-moon bg-moon-night/85 p-4 font-sans text-moon-white tabular-nums motion-reduce:animate-none", className)}>
      <header>
        <h2 id={titleId} className="text-xl font-medium">
          {title}
        </h2>
        {placing && (
          <p className="text-[13px] text-moon-mute">
            You placed {ordinal(placing.rank)} of {placing.of}
          </p>
        )}
      </header>
      <ol aria-label="Top three" className="shrink-0 text-sm">
        {top.slice(0, 3).map((p, i) => {
          const rank = p.rank ?? i + 1;
          return (
            <li key={p.id} className={cn("grid grid-cols-[5rem_minmax(0,1fr)_auto] items-center gap-2 border-b border-moon-line py-2", rank === 1 && "text-moon-green")}>
              <span className={rank === 1 ? undefined : "text-moon-mute"}>{ordinal(rank)} place</span>
              <span className="truncate">
                {p.name}
                {p.isYou && <span className="ml-1.5 text-moon-mute">(You)</span>}
              </span>
              <span>{p.score}</span>
            </li>
          );
        })}
      </ol>
      {standings && (
        <div tabIndex={0} role="region" aria-label="Full standings" className="min-h-24 overflow-y-auto rounded-moon moon-focus moon-scroll">
          <Scoreboard {...standings} caption="Full standings" />
        </div>
      )}
      {(onPlayAgain || onExit) && (
        <div className="flex shrink-0 flex-col gap-2">
          {onPlayAgain && <Button onClick={onPlayAgain}>Play again</Button>}
          {onExit && (
            <Button variant="secondary" onClick={onExit}>
              Exit
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
