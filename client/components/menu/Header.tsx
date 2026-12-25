"use client";

import { useRouter } from "next/navigation";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { BarChart3, GraduationCap, LogOut, Settings, Users } from "lucide-react";

import { IconButton, PlayerBadge, TextField } from "@/components/ui";
import { useAccountStore } from "@/hooks/useAccountStore";
import { usePlayerStore } from "@/hooks/usePlayerStore";
import { Logo } from "./Frame";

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

const CHIP = "flex min-h-11 cursor-pointer items-center rounded-moon pr-2 text-left moon-focus disabled:cursor-not-allowed disabled:opacity-60";

function AccountChip({ disabled, onLogIn }: { disabled: boolean; onLogIn: () => void }) {
  const { account, logout } = useAccountStore();

  if (!account) {
    return (
      <button type="button" disabled={disabled} onClick={onLogIn} data-opens="account" aria-label="Guest: log in or sign up" className={CHIP}>
        <PlayerBadge name="Guest" detail="Log in" />
      </button>
    );
  }

  return (
    <Menu.Root>
      <Menu.Trigger disabled={disabled} className={CHIP}>
        <PlayerBadge name={account.username} className="max-w-44" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="start" sideOffset={4} className="z-50 min-w-40 rounded-moon border border-moon-slate bg-moon-night p-1 font-sans text-moon-white">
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

/** Guests may pick the name they play under. */
function Callsign() {
  const account = useAccountStore((s) => s.account);
  const username = usePlayerStore((s) => s.username);
  const setUsername = usePlayerStore((s) => s.setUsername);
  if (account) return null;

  return (
    <TextField
      label="Callsign"
      hideLabel
      value={username}
      onChange={(e) => setUsername(e.target.value)}
      placeholder="Callsign"
      autoComplete="off"
      spellCheck={false}
      className="w-36"
    />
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
  const router = useRouter();
  const items = [
    { key: "friends", label: "Friends", Icon: Users, badge: requests },
    { key: "stats", label: "Stats", Icon: BarChart3, badge: 0 },
    { key: "tutorial", label: "Tutorial", Icon: GraduationCap, badge: 0 },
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
          onClick={() => {
            if (key !== "tutorial") return onOpen(key);
            onTutorial();
            router.push("/tutorial");
          }}
          data-opens={key}
          aria-current={current === key ? "page" : undefined}
          className="[&>span:last-child]:short:sr-only [&>span:last-child]:max-[359px]:sr-only"
        />
      ))}
    </nav>
  );
}
