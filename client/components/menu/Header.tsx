"use client";

import * as Menu from "@radix-ui/react-dropdown-menu";
import { BarChart3, ChevronDown, LogOut, Pencil, Settings, Users } from "lucide-react";

import { IconButton } from "@/components/ui";
import { useAccountStore } from "@/hooks/useAccountStore";
import { usePlayerStore } from "@/hooks/usePlayerStore";
import { Logo } from "./Frame";

/** Logo, then who you are. */
export function Identity({ disabled, onHome, onLogIn }: { disabled: boolean; onHome: () => void; onLogIn: () => void }) {
  const account = useAccountStore((s) => s.account);
  return (
    <>
      <Logo onClick={disabled ? undefined : onHome} />
      <div className="col-span-2 row-start-2 mt-1 sm:col-span-1 sm:mt-2 sm:short:col-start-2 sm:short:row-start-1 sm:short:mt-0">
        {account ? <Account name={account.username} disabled={disabled} /> : <Guest disabled={disabled} onLogIn={onLogIn} />}
      </div>
    </>
  );
}

/** An orb with your initial on it: cut like the one beside the ball. */
function OrbBadge({ name }: { name: string }) {
  return (
    <span aria-hidden className="relative flex size-11 shrink-0 items-center justify-center">
      <svg viewBox="0 0 44 44" className="absolute inset-0 size-full">
        <path d="M14 3h16l11 11-19 8z" fill="#ffdc8a" />
        <path d="M14 3 3 14v16l19-8z" fill="#ffcb5c" />
        <path d="M41 14v16L30 41l-8-19z" fill="#ffb930" />
        <path d="M3 30l11 11h16l-8-19z" fill="#f29417" />
      </svg>
      <span className="relative font-game text-xl leading-none text-moon-night">{name.trim().charAt(0).toUpperCase() || "?"}</span>
    </span>
  );
}

function Account({ name, disabled }: { name: string; disabled: boolean }) {
  const logout = useAccountStore((s) => s.logout);
  return (
    <Menu.Root>
      <Menu.Trigger disabled={disabled} className="group flex min-h-11 cursor-pointer items-center gap-2.5 rounded-moon pr-2 text-left moon-focus disabled:cursor-not-allowed disabled:opacity-60">
        <OrbBadge name={name} />
        <span className="max-w-44 truncate font-game text-xl leading-tight moon-shadow">{name}</span>
        <ChevronDown aria-hidden strokeWidth={2} className="size-4 shrink-0 text-moon-haze transition-transform group-data-[state=open]:rotate-180" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={4} className="z-50 min-w-40 rounded-moon border border-moon-line bg-moon-raised p-1 font-sans text-moon-white">
          <Menu.Item
            onSelect={() => void logout()}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-moon px-3 text-sm outline-none data-[highlighted]:bg-moon-white/10"
          >
            <LogOut aria-hidden strokeWidth={1.5} className="size-4" />
            Log out
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** Guests write the name they play under straight onto the screen. */
function Guest({ disabled, onLogIn }: { disabled: boolean; onLogIn: () => void }) {
  const username = usePlayerStore((s) => s.username);
  const setUsername = usePlayerStore((s) => s.setUsername);

  return (
    <div className="flex items-center gap-2.5">
      <OrbBadge name={username} />
      <div>
        <label className="group flex cursor-text items-center gap-1.5 border-b border-moon-slate/70 focus-within:border-moon-ember hover:border-moon-white focus-within:hover:border-moon-ember">
          <span className="sr-only">Callsign</span>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Callsign"
            autoComplete="off"
            spellCheck={false}
            className="h-8 w-36 min-w-0 bg-transparent font-game text-xl leading-none text-moon-white caret-moon-ember outline-none moon-shadow placeholder:text-moon-mute short:h-7"
          />
          <Pencil aria-hidden strokeWidth={1.75} className="size-3.5 shrink-0 text-moon-haze group-focus-within:text-moon-ember" />
        </label>
        <p className="mt-1 text-xs text-moon-haze moon-shadow short:mt-0.5">
          Guest ·{" "}
          <button
            type="button"
            disabled={disabled}
            onClick={onLogIn}
            data-opens="account"
            aria-label="Log in or sign up"
            className="relative cursor-pointer rounded-moon font-medium text-moon-ember underline-offset-4 moon-focus before:absolute before:-inset-x-3 before:-top-1 before:-bottom-4 enabled:hover:underline disabled:cursor-not-allowed disabled:opacity-60"
          >
            Log in
          </button>
        </p>
      </div>
    </div>
  );
}

export type NavScreen = "friends" | "stats" | "settings";

export function Nav({
  current,
  requests,
  disabled,
  onOpen,
}: {
  current: string;
  /** Friend requests waiting for an answer. */
  requests: number;
  disabled: { friends: boolean; stats: boolean; settings: boolean };
  onOpen: (screen: NavScreen) => void;
}) {
  const items = [
    { key: "friends", label: "Friends", Icon: Users, badge: requests },
    { key: "stats", label: "Stats", Icon: BarChart3, badge: 0 },
    { key: "settings", label: "Settings", Icon: Settings, badge: 0 },
  ] as const;

  return (
    <nav aria-label="Menu" className="col-start-2 row-start-1 flex shrink-0 gap-1 justify-self-end sm:row-span-2 sm:gap-5 sm:short:col-start-3 sm:short:row-span-1">
      {items.map(({ key, label, Icon, badge }) => (
        <IconButton
          key={key}
          label={label}
          caption={label}
          icon={Icon}
          count={badge}
          disabled={disabled[key]}
          onClick={() => onOpen(key)}
          data-opens={key}
          aria-current={current === key ? "page" : undefined}
          quiet
          className="[&>span:last-child]:short:sr-only [&>span:last-child]:max-[359px]:sr-only"
        />
      ))}
    </nav>
  );
}
