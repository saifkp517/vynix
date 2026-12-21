import { usePlayerStore } from "@/hooks/usePlayerStore";
import type { RoomMode } from "../../../shared/teams";

const CHOICES: { mode: RoomMode; name: string }[] = [
  { mode: "ffa", name: "Free for all" },
  { mode: "teams", name: "Teams" },
];

/** What Find Match looks for. Real radio buttons, like RolePicker. */
export function ModePicker({ disabled }: { disabled: boolean }) {
  const mode = usePlayerStore((s) => s.mode);
  const setMode = usePlayerStore((s) => s.setMode);
  return (
    <fieldset disabled={disabled} className="grid grid-cols-2 gap-1 rounded-full border border-white/[0.08] bg-black/20 p-1 disabled:opacity-50">
      <legend className="sr-only">Mode</legend>
      {CHOICES.map(({ mode: value, name }) => (
        <label
          key={value}
          className="cursor-pointer rounded-full py-2 text-center text-xs text-neutral-300 transition-colors hover:text-white has-[:checked]:bg-emerald-400/15 has-[:checked]:font-medium has-[:checked]:text-emerald-300 has-[:disabled]:cursor-not-allowed has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-emerald-400/60"
        >
          <input
            type="radio"
            name="mode"
            value={value}
            checked={mode === value}
            onChange={() => setMode(value)}
            className="sr-only"
          />
          {name}
        </label>
      ))}
    </fieldset>
  );
}
