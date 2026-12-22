"use client";

import Link from "next/link";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { BarChart3, GraduationCap, LogOut, Pencil, Settings, User, Users } from "lucide-react";

import { useAccountStore } from "@/hooks/useAccountStore";
import { usePlayerStore } from "@/hooks/usePlayerStore";
import { Logo } from "./Frame";
import { RING } from "./theme";

/** Logo, then who you are. */
export function Identity({ disabled, onHome, onLogIn }: { disabled: boolean; onHome: () => void; onLogIn: () => void }) {
  return (
    <>
      <Logo onClick={disabled ? undefined : onHome} />
      <div className="col-span-2 row-start-2 flex items-center gap-2 sm:col-span-1 sm:short:col-start-2 sm:short:row-start-1">
        <AccountChip disabled={disabled} onLogIn={onLogIn} />
        <Callsign />
      </div>
    </>
  );
}

const CHIP = `flex min-h-11 items-center gap-2 rounded-lg pr-1 text-sm text-white enabled:hover:text-emerald-300 disabled:opacity-60 ${RING}`;

function AccountChip({ disabled, onLogIn }: { disabled: boolean; onLogIn: () => void }) {
  const { account, logout } = useAccountStore();

  const avatar = (
    <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/20 bg-white/15 text-[11px] font-semibold uppercase text-white">
      {account ? account.username[0] : <User className="h-3.5 w-3.5" />}
    </span>
  );

  if (!account) {
    return (
      <button type="button" disabled={disabled} onClick={onLogIn} data-opens="account" aria-label="Guest: log in or sign up" className={CHIP}>
        {avatar}
        Guest
      </button>
    );
  }

  return (
    <Menu.Root>
      <Menu.Trigger disabled={disabled} className={CHIP}>
        {avatar}
        <span className="max-w-32 truncate">{account.username}</span>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={4} className="z-50 min-w-40 rounded-xl border border-white/10 bg-neutral-950/95 p-1 font-sans text-white shadow-2xl">
          <Menu.Item
            onSelect={() => void logout()}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm outline-none data-[highlighted]:bg-white/10"
          >
            <LogOut aria-hidden className="h-4 w-4" />
            Log out
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** Guests may pick the name they play under. */
function Callsign() {
  const account = useAccountStore((s) => s.account);
  const username = usePlayerStore((s) => s.username);
  const setUsername = usePlayerStore((s) => s.setUsername);
  if (account) return null;

  return (
    <label className="flex min-h-11 items-center gap-1.5 border-l border-white/15 pl-2.5 text-neutral-300">
      <Pencil aria-hidden className="h-3 w-3 shrink-0" />
      <span className="sr-only">Callsign</span>
      <input
        type="text"
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        placeholder="Callsign"
        autoComplete="off"
        spellCheck={false}
        className="min-h-11 w-28 border-b border-transparent bg-transparent text-base text-neutral-200 placeholder:text-neutral-500 hover:border-white/20 focus:border-emerald-400/70 focus:outline-none sm:w-32 sm:text-sm"
      />
    </label>
  );
}

export type NavScreen = "friends" | "stats" | "settings";

export function Nav({
  current,
  requests,
  disabled,
  onOpen,
  onTutorial,
}: {
  current: string;
  /** Friend requests waiting for an answer. */
  requests: number;
  disabled: { friends: boolean; stats: boolean; tutorial: boolean; settings: boolean };
  onOpen: (screen: NavScreen) => void;
  onTutorial: () => void;
}) {
  const items = [
    { key: "friends", label: "Friends", Icon: Users, badge: requests },
    { key: "stats", label: "Stats", Icon: BarChart3, badge: 0 },
    { key: "tutorial", label: "Tutorial", Icon: GraduationCap, badge: 0 },
    { key: "settings", label: "Settings", Icon: Settings, badge: 0 },
  ] as const;

  return (
    <nav aria-label="Menu" className="col-start-2 row-start-1 flex shrink-0 gap-1 justify-self-end sm:row-span-2 sm:gap-5 sm:short:col-start-3 sm:short:row-span-1">
      {items.map(({ key, label, Icon, badge }) => {
        const selected = current === key;
        const off = disabled[key];
        const className = `group flex w-12 max-[359px]:w-11 flex-col items-center gap-2 rounded-xl ${off ? "cursor-not-allowed opacity-40" : ""} ${RING}`;
        const content = (
          <>
            <span
              className={`relative flex h-11 w-11 items-center justify-center rounded-full border transition-colors sm:h-[47px] sm:w-[47px] sm:short:h-11 sm:short:w-11 ${
                selected
                  ? "border-emerald-400 bg-emerald-400/15 text-emerald-300"
                  : `border-white/15 bg-black/35 text-neutral-200 ${off ? "" : "group-hover:bg-white/10 group-hover:text-white"}`
              }`}
            >
              <Icon aria-hidden className="h-5 w-5" />
              {badge > 0 && (
                <span aria-hidden className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-400 px-1 text-[11px] font-semibold text-emerald-950">
                  {badge}
                </span>
              )}
            </span>
            <span className={`text-[11px] leading-none short:sr-only max-[359px]:sr-only sm:text-[13px] ${selected ? "text-emerald-300" : "text-neutral-300"}`}>
              {label}
            </span>
          </>
        );
        const name = badge > 0 ? `${label}, ${badge} new ${badge === 1 ? "request" : "requests"}` : label;

        if (key === "tutorial" && !off) {
          return (
            <Link key={key} href="/tutorial" onClick={onTutorial} aria-label={name} title={label} className={className}>
              {content}
            </Link>
          );
        }
        return (
          <button
            key={key}
            type="button"
            disabled={off}
            onClick={key === "tutorial" ? undefined : () => onOpen(key)}
            data-opens={key}
            aria-current={selected ? "page" : undefined}
            aria-label={name}
            title={label}
            className={className}
          >
            {content}
          </button>
        );
      })}
    </nav>
  );
}
