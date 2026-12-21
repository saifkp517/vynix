import { Flame, Footprints } from "lucide-react";

import { usePlayerStore } from "@/hooks/usePlayerStore";
import type { Role } from "../../../shared/roles";

const CHOICES: { role: Role; name: string; text: string; Icon: typeof Flame }[] = [
  { role: "wizard", name: "Wizard", text: "Throws fireballs from afar", Icon: Flame },
  { role: "stomper", name: "Stomper", text: "Ground slam, hits all around", Icon: Footprints },
];

/** The role for the next match. Real radio buttons, so arrow keys and screen readers work. */
export function RolePicker({ disabled }: { disabled: boolean }) {
  const role = usePlayerStore((s) => s.role);
  const setRole = usePlayerStore((s) => s.setRole);
  return (
    <fieldset disabled={disabled} className="grid grid-cols-2 gap-2 disabled:opacity-50">
      <legend className="sr-only">Role</legend>
      {CHOICES.map(({ role: value, name, text, Icon }) => (
        <label
          key={value}
          className="group flex cursor-pointer items-center gap-2.5 rounded-2xl border border-white/[0.08] bg-black/20 px-3 py-2.5 transition-colors hover:bg-white/[0.06] has-[:checked]:border-emerald-400/60 has-[:checked]:bg-emerald-400/10 has-[:disabled]:cursor-not-allowed has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-emerald-400/60"
        >
          <input
            type="radio"
            name="role"
            value={value}
            checked={role === value}
            onChange={() => setRole(value)}
            className="sr-only"
          />
          <Icon aria-hidden className="h-5 w-5 shrink-0 text-neutral-400 group-has-[:checked]:text-emerald-300" />
          <span className="min-w-0">
            <span className="block text-sm font-medium text-white">{name}</span>
            <span className="block text-[11px] leading-tight text-neutral-400">{text}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
