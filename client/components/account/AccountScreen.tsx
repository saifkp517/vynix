"use client";

import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";

import { Screen } from "@/components/menu/Frame";
import { INPUT, PANEL, PRIMARY, RING, SECONDARY } from "@/components/menu/theme";
import { useAccountStore } from "@/hooks/useAccountStore";

export type AccountMode = "signup" | "login";

/** Sign-up / log-in form. Calls `onDone` once logged in, or to give up. */
export function AccountScreen({
  mode,
  onModeChange,
  onDone,
}: {
  mode: AccountMode;
  onModeChange: (mode: AccountMode) => void;
  onDone: () => void;
}) {
  const enter = useAccountStore((s) => s.enter);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isSignup = mode === "signup";
  const title = isSignup ? "Create your account" : "Log in";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await enter(mode, username, password);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      setBusy(false);
    }
  };

  const switchMode = () => {
    setUsername("");
    setPassword("");
    setError(null);
    onModeChange(isSignup ? "login" : "signup");
  };

  return (
    <Screen
      title={title}
      bar={
        <>
          <button type="button" onClick={onDone} className={SECONDARY}>
            Back
          </button>
          <button type="submit" form="account-form" disabled={busy} className={`${PRIMARY} flex-1 sm:w-72 sm:flex-none sm:short:w-64`}>
            {busy && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
            {isSignup ? "Sign up" : "Log in"}
          </button>
        </>
      }
    >
      <div className={`${PANEL} m-auto w-full max-w-sm p-6 short:max-w-xl short:p-3`}>
        <h2 className="mb-4 font-display text-xl font-medium short:mb-2 short:text-base">{title}</h2>
        <form id="account-form" onSubmit={submit} className="flex flex-col gap-4 short:grid short:grid-cols-2 short:gap-2">
          <div>
            <label htmlFor="account-username" className="mb-1.5 block text-xs text-neutral-300 short:mb-1">Username</label>
            <input
              id="account-username"
              name="username"
              autoFocus
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              maxLength={16}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              aria-describedby={isSignup ? "account-username-help" : undefined}
              className={INPUT}
            />
            {isSignup && (
              <p id="account-username-help" className="mt-1.5 text-[11px] text-neutral-400 short:mt-1">
                3–16 letters, numbers or underscores. This is your callsign in matches.
              </p>
            )}
          </div>

          <div>
            <label htmlFor="account-password" className="mb-1.5 block text-xs text-neutral-300 short:mb-1">Password</label>
            <input
              id="account-password"
              name="password"
              type="password"
              autoComplete={isSignup ? "new-password" : "current-password"}
              required
              minLength={isSignup ? 8 : undefined}
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-describedby={isSignup ? "account-password-help" : undefined}
              className={INPUT}
            />
            {isSignup && (
              <p id="account-password-help" className="mt-1.5 text-[11px] text-neutral-400 short:mt-1">
                At least 8 characters. There’s no password reset yet, so keep it safe.
              </p>
            )}
          </div>
        </form>

        {error && <p role="alert" className="mt-3 text-xs text-red-300">{error}</p>}

        <p className="mt-3 text-xs text-neutral-400 short:mt-1">
          {isSignup ? "Already have an account?" : "New here?"}{" "}
          <button type="button" onClick={switchMode} className={`min-h-11 rounded px-1 text-white underline underline-offset-4 ${RING}`}>
            {isSignup ? "Log in" : "Sign up"}
          </button>
        </p>
      </div>
    </Screen>
  );
}
