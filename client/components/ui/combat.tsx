// What happens in a fight: kill message, score popups, kill feed, level banner,
// death notice, effect timers and join/leave lines. Nothing here keeps time:
// the caller adds and removes items.
import { Crosshair, Flame, Sparkle, Swords, type LucideIcon } from "lucide-react";

import { cn, LINE } from "./base";

export type KillMethod = "slam" | "fireball";

const METHOD: Record<KillMethod, { verb: string; icon: LucideIcon }> = {
  slam: { verb: "Slammed", icon: Swords },
  fireball: { verb: "Burned", icon: Flame },
};
const UNKNOWN_METHOD = { verb: "Eliminated", icon: Crosshair };

export interface KillMessageProps {
  victim: string;
  /** Picks the icon and the verb. Leave out if unknown. */
  method?: KillMethod;
  /** Overrides the method's verb. */
  verb?: string;
  /** A second line, e.g. "Double kill". */
  streak?: string;
  className?: string;
}

/** "Slammed Player_7": the local player's own kill. */
export function KillMessage({ victim, method, verb, streak, className }: KillMessageProps) {
  const { icon: Icon, verb: defaultVerb } = method ? METHOD[method] : UNKNOWN_METHOD;
  return (
    <div role="status" className={cn("flex max-w-full animate-moon-in items-start gap-2.5 font-sans text-moon-white motion-reduce:animate-none", className)}>
      <Icon {...LINE} className="mt-1 size-5 shrink-0 moon-icon-shadow" />
      <div className="min-w-0 moon-shadow">
        <p className="truncate text-lg leading-7 tabular-nums">
          {verb ?? defaultVerb} {victim}
        </p>
        {streak && <p className="text-sm">{streak}</p>}
      </div>
    </div>
  );
}

export interface ScorePopup {
  id: string | number;
  label: string;
  points?: number;
  /** A reward worth pointing out: drawn in the accent, with a spark. */
  emphasis?: boolean;
}

export interface ScorePopupsProps {
  popups: ScorePopup[];
  className?: string;
}

/** "+100 Kingslayer" lines. Remove a popup from the list to take it off screen. */
export function ScorePopups({ popups, className }: ScorePopupsProps) {
  return (
    <ul aria-live="polite" className={cn("flex w-max max-w-full flex-col gap-1.5 font-sans tabular-nums", className)}>
      {popups.map((p) => (
        <li key={p.id} className={cn("flex animate-moon-in items-center gap-2 motion-reduce:animate-none", p.emphasis ? "text-lg text-moon-green" : "text-base text-moon-white")}>
          <span className="flex w-5 shrink-0 justify-center">{p.emphasis && <Sparkle {...LINE} className="size-5 moon-icon-shadow" />}</span>
          <span className="moon-shadow">
            {p.points !== undefined && `+${p.points} `}
            {p.label}
          </span>
        </li>
      ))}
    </ul>
  );
}

export interface KillFeedEntry {
  id: string | number;
  killer: string;
  victim: string;
  method?: KillMethod;
  assisters?: string[];
  /** Short extra labels, e.g. "Kingslayer". */
  bonuses?: string[];
  killerIsYou?: boolean;
  victimIsYou?: boolean;
}

export interface KillFeedProps {
  /** Shown in the order given. */
  entries: KillFeedEntry[];
  /** Only the first this-many entries are shown. */
  maxRows?: number;
  className?: string;
}

function FeedName({ name, isYou }: { name: string; isYou?: boolean }) {
  return (
    <span className={cn("truncate", isYou && "font-medium underline decoration-moon-slate underline-offset-4")}>
      {name}
      {isYou && <span className="sr-only"> (you)</span>}
    </span>
  );
}

export function KillFeed({ entries, maxRows, className }: KillFeedProps) {
  const rows = maxRows === undefined ? entries : entries.slice(0, maxRows);
  return (
    <ul aria-label="Kill feed" className={cn("h-fit w-full max-w-56 rounded-moon font-sans text-sm text-moon-white moon-shadow", rows.length > 0 && "bg-moon-night/70 px-3", className)}>
      {rows.map((e) => {
        const Icon = e.method ? METHOD[e.method].icon : UNKNOWN_METHOD.icon;
        const extra = [e.assisters?.length ? `+ ${e.assisters.join(", ")}` : "", ...(e.bonuses ?? [])].filter(Boolean).join(" · ");
        return (
          <li key={e.id} className="animate-moon-in border-b border-moon-line py-1.5 last:border-b-0 motion-reduce:animate-none">
            <div className="grid min-h-5 grid-cols-[minmax(0,1fr)_1rem_minmax(0,1fr)] items-center gap-3">
              <FeedName name={e.killer} isYou={e.killerIsYou} />
              <span className="flex">
                <Icon {...LINE} className="size-4 moon-icon-shadow" />
                <span className="sr-only">{e.method ? METHOD[e.method].verb.toLowerCase() : "eliminated"}</span>
              </span>
              <FeedName name={e.victim} isYou={e.victimIsYou} />
            </div>
            {extra && <p className="truncate text-xs text-moon-mute">{extra}</p>}
          </li>
        );
      })}
    </ul>
  );
}

/** A long line, two short ones and a diamond. Mirrored for the right-hand side. */
function Ornament({ flip }: { flip?: boolean }) {
  return (
    <svg aria-hidden width="76" height="16" viewBox="0 0 76 16" fill="none" stroke="currentColor" className={cn("w-10 shrink-0 text-moon-slate moon-icon-shadow sm:w-19", flip && "-scale-x-100")}>
      <path d="M0 8H62M40 2.5H60M40 13.5H60M63.5 8L69 2.5L74.5 8L69 13.5Z" />
    </svg>
  );
}

export interface LevelBannerProps {
  level: number;
  /** Replaces "Level 3", e.g. "saif is unstoppable". */
  message?: string;
  className?: string;
}

/** Show it for a couple of seconds, then unmount it. */
export function LevelBanner({ level, message, className }: LevelBannerProps) {
  return (
    <div role="status" className={cn("flex max-w-full animate-moon-in items-center justify-center gap-3 font-sans text-moon-white motion-reduce:animate-none", className)}>
      <Ornament />
      <p className="min-w-0 text-center text-[1.375rem] leading-8 tabular-nums moon-shadow">{message ?? `Level ${level}`}</p>
      <Ornament flip />
    </div>
  );
}

export interface DeathNoticeProps {
  killer?: string;
  respawnInSeconds?: number;
  className?: string;
}

/** Text only, so the kill cam behind stays visible. */
export function DeathNotice({ killer, respawnInSeconds, className }: DeathNoticeProps) {
  return (
    <div className={cn("animate-moon-in text-center font-sans tabular-nums moon-shadow motion-reduce:animate-none", className)}>
      <p role="status" className="text-lg text-moon-white">
        {killer ? `Eliminated by ${killer}` : "Eliminated"}
      </p>
      {respawnInSeconds !== undefined && <p className="mt-1 text-[13px] text-moon-haze">Respawn in {Math.max(0, Math.ceil(respawnInSeconds))}s</p>}
    </div>
  );
}

export interface EffectStatusProps {
  name: string;
  secondsLeft: number;
  /** A CSS colour for the small marker. Slate by default. */
  color?: string;
  className?: string;
}

/** One effect on the local player, e.g. "Speed 8s". */
export function EffectStatus({ name, secondsLeft, color, className }: EffectStatusProps) {
  return (
    <p className={cn("flex w-fit items-center gap-2 font-sans text-[13px] text-moon-white tabular-nums moon-shadow", className)}>
      <span aria-hidden className="size-2 shrink-0 rotate-45 border border-moon-slate" style={color ? { borderColor: color } : undefined} />
      {name}
      <span className="text-moon-haze">{Math.max(0, Math.ceil(secondsLeft))}s</span>
    </p>
  );
}

export interface RoomNoticeProps {
  name: string;
  event: "joined" | "left";
  className?: string;
}

/** "saif joined". Put a list of them inside one element with role="status". */
export function RoomNotice({ name, event, className }: RoomNoticeProps) {
  return (
    <p className={cn("flex w-fit max-w-56 animate-moon-in gap-1 font-sans text-[13px] text-moon-haze moon-shadow motion-reduce:animate-none", className)}>
      <span className="truncate text-moon-white">{name}</span>
      <span>{event}</span>
    </p>
  );
}
