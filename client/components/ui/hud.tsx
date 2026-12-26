// The match HUD: clock, team points, health and mana, abilities, radar, ping.
import type { ReactNode } from "react";
import { Shield, Swords, type LucideIcon } from "lucide-react";

import { BOLD, clamp01, cn } from "./base";

export interface MatchTimerProps {
  ms: number;
  className?: string;
}

/** mm:ss, rounded up. Pulses through the last ten seconds. */
export function MatchTimer({ ms, className }: MatchTimerProps) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const text = `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  return (
    <p
      role="timer"
      aria-label={`Time left ${text}`}
      className={cn("w-fit font-game text-[1.75rem] leading-9 text-moon-white tabular-nums moon-shadow", total > 0 && total <= 10 && "animate-moon-pulse motion-reduce:animate-none", className)}
    >
      {text}
    </p>
  );
}

export interface TeamScoreProps {
  name: string;
  score: number;
  /** A CSS colour. */
  color: string;
  isYours?: boolean;
  className?: string;
}

/** One team's points, to sit beside the clock. */
export function TeamScore({ name, score, color, isYours, className }: TeamScoreProps) {
  return (
    <div className={cn("flex min-w-14 flex-col items-center font-game tabular-nums [word-spacing:0.1em] moon-shadow", className)}>
      <span className="font-game text-2xl leading-7" style={{ color }}>
        {score}
      </span>
      <span className="text-[13px] leading-tight text-moon-white">
        {name}
        {isYours && <span className="text-moon-haze"> · you</span>}
      </span>
      <span aria-hidden className="mt-1 h-0.5 w-full" style={{ background: isYours ? color : "transparent" }} />
    </div>
  );
}

/** Above this many, the row of pips becomes one pip and a count. */
const MAX_PIPS = 5;

export interface StatBarProps {
  label: string;
  value: number;
  max: number;
  /** Health is white, mana is slate. */
  tone?: "health" | "mana";
  /** Values above `max` are extra lives: the bar shows the current one, pips count the others. */
  stacked?: boolean;
  /** At or under this share of `max` the bar turns red and pulses. Health only; 0 turns it off. */
  lowAt?: number;
  className?: string;
}

export function StatBar({ label, value, max, tone = "health", stacked, lowAt = 0.3, className }: StatBarProps) {
  const shown = Math.max(0, Math.ceil(value));
  const pips = stacked && max > 0 && value > max ? Math.ceil(value / max) - 1 : 0;
  const fill = clamp01(max > 0 ? (value - pips * max) / max : 0);
  const low = tone === "health" && lowAt > 0 && max > 0 && value <= max * lowAt;
  const text = pips ? `${shown}` : `${shown} / ${max}`;

  return (
    <div className={cn("w-full font-game text-sm leading-tight tabular-nums", className)}>
      <div className="mb-1 flex items-center justify-between gap-2 moon-shadow">
        <span className={cn("flex items-center gap-2", low ? "text-moon-red" : "text-moon-haze")}>
          {low ? `Low ${label.toLowerCase()}` : label}
          {pips > 0 && (
            <span aria-hidden className="flex items-center gap-1 moon-icon-shadow">
              {Array.from({ length: pips > MAX_PIPS ? 1 : pips }, (_, i) => (
                <span key={i} className="size-2 rotate-45 rounded-[1px] bg-moon-white" />
              ))}
              {pips > MAX_PIPS && <span className="text-moon-white">×{pips}</span>}
            </span>
          )}
        </span>
        <span className={low ? "text-moon-red" : "text-moon-haze"}>{text}</span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={Math.max(max, shown)}
        aria-valuenow={shown}
        aria-valuetext={low ? `${text}, low` : text}
        className={cn("h-3 rounded-[4px] p-0.5", low ? "bg-moon-red/40" : "bg-moon-well/80")}
      >
        <div className="h-full overflow-hidden rounded-[2px]">
          <div
            className={cn("h-full w-full moon-cut transition-transform [transition-duration:200ms] motion-reduce:transition-none", low ? "animate-moon-pulse bg-moon-red motion-reduce:animate-none" : tone === "mana" ? "bg-moon-mute" : "bg-moon-white")}
            style={{ transform: `translateX(${(fill - 1) * 100}%)` }}
          />
        </div>
      </div>
    </div>
  );
}

const ABILITY_ICON: Record<"slam" | "shield", LucideIcon> = { slam: Swords, shield: Shield };

export interface AbilityIndicatorProps {
  name: string;
  icon: "slam" | "shield";
  /** The key or gesture, e.g. "E" or "Right mouse". */
  hint?: string;
  /** Share of the recharge still to go: 1 just used, 0 ready. */
  cooldown?: number;
  /** In use right now, e.g. the shield is up. */
  active?: boolean;
  /** Ready but cannot be used, e.g. not enough mana. */
  unavailable?: boolean;
  className?: string;
}

export function AbilityIndicator({ name, icon, hint, cooldown = 0, active, unavailable, className }: AbilityIndicatorProps) {
  const Icon = ABILITY_ICON[icon];
  const left = clamp01(cooldown);
  const state = active ? "active" : left > 0 ? "recharging" : unavailable ? "unavailable" : "ready";
  return (
    <div
      className={cn(
        "relative flex items-center gap-1.5 rounded-moon px-2 py-1.5 font-game text-[15px] leading-tight moon-shadow",
        active && "bg-moon-night moon-ember-tint",
        state === "ready" || state === "active" ? "text-moon-white" : "text-moon-mute",
        className,
      )}
    >
      <Icon {...BOLD} className="size-4 shrink-0 moon-icon-shadow" />
      <span>{name}</span>
      {hint && <span className="font-sans text-xs text-moon-haze">{hint}</span>}
      <span className="sr-only">, {state}</span>
      {left > 0 && (
        <span aria-hidden className="absolute inset-x-2 bottom-0 h-0.5 overflow-hidden bg-moon-slate/40">
          <span className="block h-full w-full origin-left bg-moon-ember transition-transform [transition-duration:100ms] [transition-timing-function:linear] motion-reduce:transition-none" style={{ transform: `scaleX(${1 - left})` }} />
        </span>
      )}
    </div>
  );
}

export interface PlayerHudProps {
  /** Total health; above `maxHealth` it counts as stacked lives. */
  health: number;
  maxHealth?: number;
  mana: number;
  maxMana?: number;
  abilities?: AbilityIndicatorProps[];
  className?: string;
}

/** Health, mana and abilities together. */
export function PlayerHud({ health, maxHealth = 100, mana, maxMana = 100, abilities, className }: PlayerHudProps) {
  return (
    <div className={cn("flex w-full max-w-66 flex-col gap-2", className)}>
      <StatBar label="Health" value={health} max={maxHealth} stacked />
      <StatBar label="Mana" value={Math.floor(mana)} max={maxMana} tone="mana" />
      {!!abilities?.length && (
        <div className="-mx-2 mt-1 flex flex-wrap gap-1">
          {abilities.map((a) => (
            <AbilityIndicator key={a.name} {...a} />
          ))}
        </div>
      )}
    </div>
  );
}

export interface RadarBlip {
  id: string | number;
  /** -1 (left) to 1 (right). */
  x: number;
  /** -1 (top) to 1 (bottom), like screen coordinates. */
  y: number;
  /** A CSS colour, e.g. a team's. */
  color?: string;
}

export interface RadarFrameProps {
  blips?: RadarBlip[];
  /** Drawn over the frame and clipped to the circle, e.g. a full-size canvas. */
  children?: ReactNode;
  /** Diameter in px. */
  size?: number;
  className?: string;
}

/** The static radar ring and cross hairs. */
export function RadarFrame({ blips, children, size = 128, className }: RadarFrameProps) {
  return (
    <div role="img" aria-label="Radar" className={cn("relative shrink-0 rounded-full bg-moon-night/60", className)} style={{ width: size, height: size }}>
      <svg aria-hidden viewBox="0 0 100 100" className="absolute inset-0 size-full overflow-visible text-moon-slate" fill="none" stroke="currentColor">
        <circle cx="50" cy="50" r="50" stroke="#2f3949" strokeWidth="4" vectorEffect="non-scaling-stroke" />
        <path d="M50 0V100M0 50H100" strokeOpacity="0.35" vectorEffect="non-scaling-stroke" />
        <path d="M46.5 50H53.5M50 46.5V53.5" className="text-moon-white" stroke="currentColor" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="absolute inset-0 overflow-hidden rounded-full">
        {blips?.map((b) => {
          // Anything out of range sits on the rim.
          const k = Math.min(1, 0.92 / (Math.hypot(b.x, b.y) || 1));
          return (
            <span
              key={b.id}
              className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-moon-mute"
              style={{ left: `${(b.x * k + 1) * 50}%`, top: `${(b.y * k + 1) * 50}%`, backgroundColor: b.color }}
            />
          );
        })}
        {children}
      </div>
    </div>
  );
}

export interface PingIndicatorProps {
  ms: number;
  className?: string;
}

export function PingIndicator({ ms, className }: PingIndicatorProps) {
  const lit = ms < 60 ? 4 : ms < 120 ? 3 : ms < 200 ? 2 : 1;
  return (
    <div aria-label={`Ping ${Math.round(ms)} milliseconds`} role="img" className={cn("flex w-fit items-center gap-1.5 font-sans text-xs text-moon-haze tabular-nums moon-shadow", className)}>
      <svg aria-hidden width="14" height="12" viewBox="0 0 14 12" strokeWidth="1.5" strokeLinecap="round" className="moon-icon-shadow">
        {[0, 1, 2, 3].map((i) => (
          <path key={i} d={`M${1 + i * 4} 11V${8 - i * 2.4}`} className={i < lit ? "stroke-moon-white" : "stroke-moon-slate/60"} />
        ))}
      </svg>
      <span>{Math.round(ms)} ms</span>
    </div>
  );
}
