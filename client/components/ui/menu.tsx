"use client";

// The pieces menus are built from. Native elements underneath, so the usual
// attributes, forms and keyboard behaviour all work.
import { useId, type ComponentProps, type ReactNode } from "react";
import { CircleAlert, Info, type LucideIcon } from "lucide-react";

import { clamp01, cn, LINE } from "./base";

const DISABLED = "disabled:cursor-not-allowed disabled:opacity-40";

export interface ButtonProps extends ComponentProps<"button"> {
  /** Primary is the screen's one main action. */
  variant?: "primary" | "secondary";
  size?: "lg" | "md" | "sm";
}

export function Button({ variant = "primary", size = "md", type = "button", className, ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 rounded-moon leading-none transition-[background-color,border-color] moon-focus",
        size === "sm" ? "px-3" : "px-5",
        size === "lg" && "h-16 short:h-14",
        variant === "primary"
          ? cn("moon-ember-button font-game text-moon-night", size === "lg" ? "text-[1.75rem] short:text-2xl" : size === "md" ? "text-lg" : "text-sm")
          : cn("border font-sans font-medium", size === "lg" ? "text-base" : size === "md" ? "text-sm" : "text-xs"),
        variant === "secondary" && "border-moon-slate bg-moon-night/70 text-moon-white enabled:hover:border-moon-white enabled:hover:bg-moon-raised",
        DISABLED,
        className,
      )}
      {...props}
    />
  );
}

export interface IconButtonProps extends Omit<ComponentProps<"button">, "children"> {
  /** The accessible name. */
  label: string;
  /** A lucide icon component. */
  icon: LucideIcon;
  /** Short visible text under the icon; keep it part of `label`. */
  caption?: string;
  /** A small number on the corner, e.g. friend requests. Hidden at 0. */
  count?: number;
  /** No box, for icons on the open sky. The current one lights up instead. */
  quiet?: boolean;
}

export function IconButton({ label, icon: Icon, caption, count = 0, quiet = false, type = "button", className, ...props }: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={count > 0 ? `${label}, ${count} new` : label}
      title={label}
      className={cn("group inline-flex min-w-11 cursor-pointer flex-col items-center gap-1.5 rounded-moon font-sans text-moon-white moon-focus", DISABLED, className)}
      {...props}
    >
      <span
        className={cn(
          "relative flex size-11 items-center justify-center rounded-moon",
          quiet
            ? "moon-icon-shadow group-enabled:group-hover:bg-moon-white/10 group-aria-[current=page]:text-moon-ember"
            : "border border-moon-slate bg-moon-night/70 group-enabled:group-hover:border-moon-white group-aria-[current=page]:border-moon-white group-aria-[current=page]:bg-moon-white/10",
        )}
      >
        <Icon {...LINE} className="size-5" />
        {count > 0 && (
          <span aria-hidden className="absolute -top-1.5 -right-1.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-moon-white px-1 text-[11px] font-medium text-moon-night tabular-nums">
            {count}
          </span>
        )}
      </span>
      {caption && <span className={cn("text-xs moon-shadow", quiet ? "text-moon-haze group-aria-[current=page]:text-moon-ember" : "text-moon-mute")}>{caption}</span>}
    </button>
  );
}

export interface ToggleProps {
  /** What it switches. */
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Keep the label for screen readers only. */
  hideLabel?: boolean;
  disabled?: boolean;
  className?: string;
}

/** An on/off switch. */
export function Toggle({ label, checked, onChange, hideLabel, disabled, className }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn("inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-between gap-3 rounded-moon font-sans text-sm text-moon-white moon-shadow moon-focus", DISABLED, className)}
    >
      <span className={hideLabel ? "sr-only" : undefined}>{label}</span>
      <span aria-hidden className={cn("flex h-5 w-9 shrink-0 items-center rounded-full border p-0.5", checked ? "border-moon-white bg-moon-white" : "border-moon-slate bg-moon-night/70")}>
        <span className={cn("size-3.5 rounded-full transition-transform motion-reduce:transition-none", checked ? "translate-x-4 bg-moon-night" : "bg-moon-slate")} />
      </span>
    </button>
  );
}

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string | number> {
  /** What is being chosen. */
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Radio group name, if it goes in a form. */
  name?: string;
  hideLabel?: boolean;
  disabled?: boolean;
  className?: string;
}

/** One choice out of a few, as real radio buttons. */
export function SegmentedControl<T extends string | number>({ label, options, value, onChange, name, hideLabel, disabled, className }: SegmentedControlProps<T>) {
  const id = useId();
  return (
    <fieldset disabled={disabled} className={cn("min-w-0 font-sans disabled:opacity-40", className)}>
      <legend className={hideLabel ? "sr-only" : "mb-1.5 text-xs text-moon-mute moon-shadow"}>{label}</legend>
      <div className="flex gap-0.5 rounded-moon border border-moon-slate bg-moon-night/70 p-0.5">
        {options.map((o) => (
          <label
            key={o.value}
            className="flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[4px] px-2 text-center text-[13px] text-moon-mute hover:text-moon-white has-checked:bg-moon-white/10 has-checked:font-medium has-checked:text-moon-white has-disabled:cursor-not-allowed has-disabled:opacity-40 has-focus-visible:outline-2 has-focus-visible:outline-moon-white"
          >
            <input type="radio" name={name ?? id} checked={value === o.value} disabled={o.disabled} onChange={() => onChange(o.value)} className="sr-only" />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  /** How the value reads, e.g. (v) => `${v.toFixed(2)}x`. */
  format?: (value: number) => string;
  disabled?: boolean;
  className?: string;
}

export function Slider({ label, value, min, max, step = 1, onChange, format = String, disabled, className }: SliderProps) {
  const id = useId();
  const share = clamp01((value - min) / (max - min));
  return (
    <div className={cn("w-full font-sans text-moon-white moon-shadow", disabled && "opacity-40", className)}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <label htmlFor={id}>{label}</label>
        <span className="text-moon-mute tabular-nums">{format(value)}</span>
      </div>
      <div className="relative flex h-11 items-center">
        <span aria-hidden className="absolute inset-x-0 h-0.5 rounded-full bg-moon-slate" />
        {/* Ends under the middle of the 16px thumb. */}
        <span aria-hidden className="absolute left-0 h-0.5 rounded-full bg-moon-white" style={{ width: `calc(8px + (100% - 16px) * ${share})` }} />
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-valuetext={format(value)}
          onChange={(e) => onChange(Number(e.target.value))}
          className="moon-range relative h-11 w-full cursor-pointer touch-pan-y rounded-moon moon-focus disabled:cursor-not-allowed"
        />
      </div>
    </div>
  );
}

export interface TextFieldProps extends ComponentProps<"input"> {
  label: string;
  hideLabel?: boolean;
  /** Shown under the field, which is marked invalid. */
  error?: string | null;
}

/** `className` goes on the wrapper; every other prop goes to the input. */
export function TextField({ label, hideLabel, error, id, className, ...props }: TextFieldProps) {
  const auto = useId();
  const inputId = id ?? auto;
  const errorId = `${inputId}-error`;
  return (
    <div className={cn("w-full min-w-0 font-sans", className)}>
      <label htmlFor={inputId} className={hideLabel ? "sr-only" : "mb-1.5 block text-xs text-moon-mute moon-shadow"}>
        {label}
      </label>
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={cn(
          "min-h-11 w-full min-w-0 rounded-moon border bg-moon-night/70 px-3 text-base text-moon-white placeholder:text-moon-mute moon-focus sm:text-sm",
          error ? "border-moon-white" : "border-moon-slate",
          DISABLED,
        )}
        {...props}
      />
      {error && (
        <p id={errorId} role="alert" className="mt-1.5 flex items-start gap-1.5 text-xs text-moon-white moon-shadow">
          <CircleAlert {...LINE} className="mt-px size-3.5 shrink-0" />
          {error}
        </p>
      )}
    </div>
  );
}

export interface PanelProps {
  title?: string;
  /** Sits at the right of the title. */
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
}

export function Panel({ title, actions, children, className }: PanelProps) {
  return (
    <section className={cn("min-w-0 rounded-moon border border-moon-line bg-moon-raised/95 px-3 py-2.5 font-sans text-sm text-moon-white", className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3">
          <h2 className="truncate font-game text-lg leading-tight">{title}</h2>
          {actions}
        </header>
      )}
      {children && <div className={title || actions ? "mt-2" : undefined}>{children}</div>}
    </section>
  );
}

export function Divider({ className }: { className?: string }) {
  return <hr className={cn("w-full border-0 border-t border-moon-line", className)} />;
}

export interface PlayerBadgeProps {
  name: string;
  /** A second line, e.g. "Guest". */
  detail?: string;
  className?: string;
}

export function PlayerBadge({ name, detail, className }: PlayerBadgeProps) {
  return (
    <div className={cn("flex min-w-0 items-center gap-2.5 font-sans text-moon-white moon-shadow", className)}>
      <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full border border-moon-slate bg-moon-night/70 text-[13px] font-medium">
        {name.trim().charAt(0).toUpperCase()}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm">{name}</span>
        {detail && <span className="block truncate text-xs text-moon-mute">{detail}</span>}
      </span>
    </div>
  );
}

export interface ListRowProps {
  name: string;
  /** A second line, e.g. "In a match" or "Host". */
  status?: string;
  /** Draws a presence dot: filled when true, hollow when false. */
  online?: boolean;
  isYou?: boolean;
  /** Nobody here, e.g. an open lobby slot. */
  empty?: boolean;
  /** Trailing buttons. */
  children?: ReactNode;
  className?: string;
}

/** A friend or a lobby slot. Renders an `li`: put rows in a `ul`. */
export function ListRow({ name, status, online, isYou, empty, children, className }: ListRowProps) {
  return (
    <li
      className={cn(
        "flex min-h-13 min-w-0 items-center gap-2.5 border px-2 py-1 font-sans text-moon-white",
        isYou ? "rounded-moon border-moon-slate bg-moon-white/5" : "border-transparent border-b-moon-line last:border-b-transparent",
        className,
      )}
    >
      {online !== undefined && (
        <span className="shrink-0">
          <span aria-hidden className={cn("block size-2 rounded-full border", online ? "border-moon-white bg-moon-white" : "border-moon-slate")} />
          <span className="sr-only">{online ? "Online" : "Offline"}</span>
        </span>
      )}
      <div className="min-w-0 flex-1 moon-shadow">
        <p className={cn("truncate text-sm", empty && "text-moon-mute")}>
          {name}
          {isYou && <span className="ml-1.5 text-moon-mute">(You)</span>}
        </p>
        {status && <p className="truncate text-xs text-moon-mute tabular-nums">{status}</p>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-1.5">{children}</div>}
    </li>
  );
}

export interface SpinnerProps {
  /** What is being waited for. */
  label?: string;
  className?: string;
}

export function Spinner({ label = "Searching", className }: SpinnerProps) {
  return (
    <div role="status" className={cn("flex w-fit items-center gap-2.5 font-sans text-sm text-moon-white tabular-nums moon-shadow", className)}>
      <svg aria-hidden viewBox="0 0 16 16" fill="none" strokeWidth="1.5" strokeLinecap="round" className="size-4 shrink-0 animate-spin motion-reduce:animate-none">
        <circle cx="8" cy="8" r="6.5" className="stroke-current opacity-30" />
        <path d="M8 1.5A6.5 6.5 0 0 1 14.5 8" className="stroke-current" />
      </svg>
      {label}
    </div>
  );
}

export interface NoticeProps {
  tone?: "info" | "error";
  children: ReactNode;
  className?: string;
}

/** A one-line message. Errors are announced at once. */
export function Notice({ tone = "info", children, className }: NoticeProps) {
  const Icon = tone === "error" ? CircleAlert : Info;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn("flex w-fit max-w-full items-start gap-2 rounded-moon border bg-moon-night/80 px-3 py-2 font-sans text-[13px] text-moon-white", tone === "error" ? "border-moon-white" : "border-moon-line", className)}
    >
      <Icon {...LINE} className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
