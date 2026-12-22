import { Crown } from "lucide-react";

import { DEFAULT_ROLE, type Role } from "../../../shared/roles";
import { RoleIcon, ROLE_NAME } from "./RoleIcon";

export interface SlotPlayer {
  socketId: string;
  username: string;
  role?: Role;
}

/** One seat in a room: who is in it, shown by their character. */
export function PlayerSlot({ player, you, host }: { player?: SlotPlayer; you?: boolean; host?: boolean }) {
  const box = "relative flex min-w-0 flex-col items-center justify-center gap-1 rounded-xl border px-1 py-1.5 short:gap-0.5 short:py-1";
  if (!player) {
    return (
      <li className={`${box} border-dashed border-white/10`}>
        <span aria-hidden className="flex h-9 w-9 items-center justify-center short:h-6 short:w-6">
          <span className="h-5 w-5 rounded-full border border-dashed border-white/20 short:h-4 short:w-4" />
        </span>
        <span className="text-[11px] leading-4 text-neutral-500">Open</span>
      </li>
    );
  }
  const role = player.role ?? DEFAULT_ROLE;
  return (
    <li className={`${box} bg-white/[0.04] ${you ? "border-emerald-400/70" : "border-white/10"}`}>
      <RoleIcon role={role} className="h-9 w-10 short:h-6 short:w-7" />
      <span className="sr-only">{ROLE_NAME[role]}</span>
      <span className="w-full truncate text-center text-[11px] leading-4 text-white">{player.username}</span>
      {host && <Crown aria-label="Host" className="absolute right-1 top-1 h-3 w-3 text-amber-300" />}
    </li>
  );
}
