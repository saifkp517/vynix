"use client";

import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { useAccountStore } from "@/hooks/useAccountStore";
import { INPUT, LobbyDialog, PRIMARY, RING } from "@/components/lobby/LobbyDialog";

export type AccountMode = "signup" | "login";

/** Sign-up / log-in form. Open while `mode` is set. */
export function AccountDialog({
  mode,
  onModeChange,
}: {
  mode: AccountMode | null;
  onModeChange: (mode: AccountMode | null) => void;
}) {
  return (
    <LobbyDialog
      open={mode !== null}
      title={mode === "login" ? "Log in" : "Create your account"}
      onClose={() => onModeChange(null)}
    >
      {mode && <AccountForm key={mode} mode={mode} onModeChange={onModeChange} />}
    </LobbyDialog>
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
        className={`${PRIMARY} w-full px-6 py-3`}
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
