// What happens in a fight: kill message, score popups, kill feed, level banner,
// death notice, effect timers and join/leave lines. Nothing here keeps time:
// the caller adds and removes items.
import { Crosshair, Flame, Swords, type LucideIcon } from "lucide-react";

import { BOLD, cn } from "./base";
import { Orb } from "./Orb";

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
      <Icon {...BOLD} className="mt-1 size-5 shrink-0 text-moon-ember moon-icon-shadow" />
      <div className="min-w-0 moon-shadow">
        <p className="truncate font-game text-xl leading-7 tabular-nums">
          {verb ?? defaultVerb} {victim}
        </p>
        {streak && <p className="font-game text-base leading-tight text-moon-ember">{streak}</p>}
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
    <ul aria-live="polite" className={cn("flex w-max max-w-full flex-col gap-1.5 font-game tabular-nums", className)}>
      {popups.map((p) => (
        <li key={p.id} className={cn("flex animate-moon-in items-center gap-2 motion-reduce:animate-none", p.emphasis ? "text-xl text-moon-ember" : "text-lg text-moon-white")}>
          <span className="flex w-5 shrink-0 justify-center">{p.emphasis && <Orb className="moon-icon-shadow" />}</span>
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
    <span className={cn("truncate", isYou && "text-moon-ember")}>
      {name}
      {isYou && <span className="sr-only"> (you)</span>}
    </span>
  );
}

export function KillFeed({ entries, maxRows, className }: KillFeedProps) {
  const rows = maxRows === undefined ? entries : entries.slice(0, maxRows);
  return (
    <ul aria-label="Kill feed" className={cn("h-fit w-full max-w-56 rounded-moon font-game text-[15px] text-moon-white moon-shadow", rows.length > 0 && "bg-moon-night/75 px-3 py-1", className)}>
      {rows.map((e) => {
        const Icon = e.method ? METHOD[e.method].icon : UNKNOWN_METHOD.icon;
        const extra = [e.assisters?.length ? `+ ${e.assisters.join(", ")}` : "", ...(e.bonuses ?? [])].filter(Boolean).join(" · ");
        return (
          <li key={e.id} className="animate-moon-in py-1.5 motion-reduce:animate-none">
            <div className="grid min-h-5 grid-cols-[minmax(0,1fr)_1rem_minmax(0,1fr)] items-center gap-3">
              <FeedName name={e.killer} isYou={e.killerIsYou} />
              <span className="flex">
                <Icon {...BOLD} className="size-4 moon-icon-shadow" />
                <span className="sr-only">{e.method ? METHOD[e.method].verb.toLowerCase() : "eliminated"}</span>
              </span>
              <FeedName name={e.victim} isYou={e.victimIsYou} />
            </div>
            {extra && <p className="truncate text-[13px] text-moon-mute">{extra}</p>}
          </li>
        );
      })}
    </ul>
  );
}

/** A cut wedge that ends in an orb. Mirrored for the right-hand side. */
function Ornament({ flip }: { flip?: boolean }) {
  return (
    <span aria-hidden className={cn("flex shrink-0 items-center gap-1.5 moon-icon-shadow", flip && "-scale-x-100")}>
      <svg viewBox="0 0 56 8" preserveAspectRatio="none" className="h-2 w-5 sm:w-14">
        <path d="M0 4 56 0v4z" fill="#ffcb5c" />
        <path d="M0 4h56v4z" fill="#f29417" />
      </svg>
      <Orb className="size-5" />
    </span>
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
      <p className="min-w-0 text-center font-game text-2xl leading-8 text-balance tabular-nums moon-shadow">{message ?? `Level ${level}`}</p>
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
      <p role="status" className="font-game text-2xl leading-tight text-moon-white">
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
      <span aria-hidden className="size-2 shrink-0 rotate-45 rounded-[1px] bg-moon-slate" style={color ? { backgroundColor: color } : undefined} />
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
