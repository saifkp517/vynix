import type { ReactNode } from "react";

/** One choice out of a few. Real radio buttons, so arrow keys and screen readers work. */
export function Segmented<T extends string | number>({
  label,
  name,
  value,
  options,
  onChange,
  disabled,
  showLabel,
  className = "",
}: {
  label: string;
  /** Radio group name: unique on screen. */
  name: string;
  value: T;
  options: readonly { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  showLabel?: boolean;
  className?: string;
}) {
  return (
    <fieldset disabled={disabled} className={`min-w-0 disabled:opacity-50 ${className}`}>
      <legend className={showLabel ? "mb-1.5 text-xs text-neutral-300" : "sr-only"}>{label}</legend>
      <div className="flex gap-0.5 rounded-xl border border-white/10 bg-black/35 p-0.5">
        {options.map((o) => (
          <label
            key={o.value}
            className="flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-2 text-[13px] text-neutral-300 transition-colors hover:text-white has-[:checked]:bg-emerald-400/15 has-[:checked]:font-medium has-[:checked]:text-emerald-300 has-[:disabled]:cursor-not-allowed has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-emerald-400/80"
          >
            <input
              type="radio"
              name={name}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              className="sr-only"
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
