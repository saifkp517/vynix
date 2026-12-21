"use client";

import { useState, type FormEvent } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Loader2, X } from "lucide-react";
import { useAccountStore } from "@/hooks/useAccountStore";

export type AccountMode = "signup" | "login";

const INPUT =
  "w-full rounded-xl border border-white/[0.12] bg-black/30 px-4 py-2.5 text-base sm:text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-emerald-400/60 focus-visible:ring-2 focus-visible:ring-emerald-400/60";
const RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/70";

/** Sign-up / log-in form. Open while `mode` is set. */
export function AccountDialog({
  mode,
  onModeChange,
}: {
  mode: AccountMode | null;
  onModeChange: (mode: AccountMode | null) => void;
}) {
  return (
    <Dialog.Root open={mode !== null} onOpenChange={(open) => !open && onModeChange(null)}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 max-h-[calc(100svh-2rem)] overflow-y-auto rounded-2xl border border-white/[0.08] bg-neutral-900/95 p-6 shadow-[0_24px_70px_-20px_rgba(0,0,0,0.8)]"
        >
          {mode && <AccountForm key={mode} mode={mode} onModeChange={onModeChange} />}
          <Dialog.Close
            aria-label="Close"
            className={`absolute right-4 top-4 rounded p-1.5 text-neutral-300 transition-colors hover:bg-white/10 ${RING}`}
          >
            <X className="h-4 w-4" />
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function AccountForm({
  mode,
  onModeChange,
}: {
  mode: AccountMode;
  onModeChange: (mode: AccountMode | null) => void;
}) {
  const enter = useAccountStore((s) => s.enter);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isSignup = mode === "signup";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await enter(mode, username, password);
      onModeChange(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Dialog.Title className="font-display text-xl font-medium text-white">
        {isSignup ? "Create your account" : "Log in"}
      </Dialog.Title>

      <div>
        <label htmlFor="account-username" className="mb-1.5 block text-xs text-neutral-300">Username</label>
        <input
          id="account-username"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={16}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          className={INPUT}
        />
        {isSignup && (
          <p className="mt-1.5 text-[11px] text-neutral-400">
            3–16 letters, numbers or underscores. This is your callsign in matches.
          </p>
        )}
      </div>

      <div>
        <label htmlFor="account-password" className="mb-1.5 block text-xs text-neutral-300">Password</label>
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
          className={INPUT}
        />
        {isSignup && (
          <p className="mt-1.5 text-[11px] text-neutral-400">
            At least 8 characters. There’s no password reset yet, so keep it safe.
          </p>
        )}
      </div>

      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}

      <button
        type="submit"
        disabled={busy}
        className={`flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-emerald-400 to-teal-300 px-6 py-3 font-display text-sm font-semibold text-emerald-950 disabled:opacity-70 ${RING}`}
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        {isSignup ? "Sign up" : "Log in"}
      </button>

      <p className="text-center text-xs text-neutral-400">
        {isSignup ? "Already have an account?" : "New here?"}{" "}
        <button
          type="button"
          onClick={() => onModeChange(isSignup ? "login" : "signup")}
          className={`rounded text-emerald-300 hover:underline ${RING}`}
        >
          {isSignup ? "Log in" : "Sign up"}
        </button>
      </p>
    </form>
  );
}
