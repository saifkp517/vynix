"use client";

import { useState, type FormEvent, type ReactNode } from "react";

import { ErrorNote, Screen } from "@/components/menu/Frame";
import { INPUT, PANEL, PRIMARY, SECONDARY, SMALL } from "@/components/menu/theme";
import { useFriendsStore } from "@/hooks/useFriendsStore";
import { errorText, lobbyRequest, type Friend } from "@/lib/lobby";

const statusOf = (f: Friend) =>
  f.room
    ? `Hosting room ${f.room.roomId} · ${f.room.playerCount}/${f.room.maxPlayers}`
    : f.playing
      ? "In a match"
      : f.online
        ? "Online"
        : "Offline";

export function FriendsScreen({ onJoin, onBack }: { onJoin: (roomId: string) => Promise<void>; onBack: () => void }) {
  const { friends, incoming, outgoing, loaded, refresh } = useFriendsStore();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<number | null>(null);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const act = (event: string, accountId: number) =>
    run(async () => {
      await lobbyRequest(event, { accountId });
      await refresh();
    });

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (await run(async () => { await lobbyRequest("friends:add", { username: name }); await refresh(); })) setName("");
  };

  // Joinable first, then online, then the rest (already alphabetical).
  const rank = (f: Friend) => (f.room ? 0 : f.online ? 1 : 2);
  const sorted = [...friends].sort((a, b) => rank(a) - rank(b));

  return (
    <Screen
      title="Friends"
      notice={<ErrorNote>{error}</ErrorNote>}
      bar={
        <>
          <button type="button" onClick={onBack} className={SECONDARY}>
            Back
          </button>
          <form onSubmit={add} className="flex min-w-0 flex-1 gap-2">
            <label htmlFor="friend-name" className="sr-only">Username to add</label>
            <input
              id="friend-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Add by username"
              maxLength={16}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              className={`${INPUT} sm:w-64`}
            />
            <button type="submit" disabled={busy || !name.trim()} className={PRIMARY}>
              Add
            </button>
          </form>
        </>
      }
    >
      <div className="mx-auto flex w-full max-w-lg flex-col gap-3 sm:my-auto short:gap-2">
        {incoming.length > 0 && (
          <Section title="Requests">
            {incoming.map((p) => (
              <Row key={p.id} name={p.username} detail="Wants to be friends">
                <button type="button" disabled={busy} onClick={() => act("friends:accept", p.id)} className={`${SMALL} !border-emerald-400/50`}>Accept</button>
                <button type="button" disabled={busy} onClick={() => act("friends:remove", p.id)} className={SMALL}>Decline</button>
              </Row>
            ))}
          </Section>
        )}

        <Section title="Your friends">
          {sorted.length === 0 && (
            <li className="py-3 text-sm text-neutral-400">
              {loaded ? "No friends yet. Add someone by their username." : "Loading…"}
            </li>
          )}
          {sorted.map((f) => (
            <Row key={f.id} name={f.username} detail={statusOf(f)} online={f.online}>
              {confirming === f.id ? (
                <>
                  <button type="button" disabled={busy} onClick={() => act("friends:remove", f.id)} className={`${SMALL} !text-red-300`}>Remove</button>
                  <button type="button" autoFocus onClick={() => setConfirming(null)} className={SMALL}>Keep</button>
                </>
              ) : (
                <>
                  {f.room && (
                    <button type="button" disabled={busy} onClick={() => run(() => onJoin(f.room!.roomId))} className={`${SMALL} !border-emerald-400/50`}>Join</button>
                  )}
                  <button type="button" aria-label={`Remove ${f.username}`} onClick={() => setConfirming(f.id)} className={`${SMALL} !border-transparent !text-neutral-400`}>
                    ✕
                  </button>
                </>
              )}
            </Row>
          ))}
        </Section>

        {outgoing.length > 0 && (
          <Section title="Sent">
            {outgoing.map((p) => (
              <Row key={p.id} name={p.username} detail="Waiting for them to accept">
                <button type="button" disabled={busy} onClick={() => act("friends:remove", p.id)} className={SMALL}>Cancel</button>
              </Row>
            ))}
          </Section>
        )}
      </div>
    </Screen>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={`${PANEL} px-4 py-3 short:py-2`}>
      <h2 className="text-xs font-medium text-neutral-400">{title}</h2>
      <ul className="divide-y divide-white/[0.06]">{children}</ul>
    </section>
  );
}

function Row({ name, detail, online, children }: { name: string; detail: string; online?: boolean; children: ReactNode }) {
  return (
    <li className="flex items-center gap-2 py-2 short:py-1">
      {online !== undefined && (
        <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${online ? "bg-emerald-400" : "bg-white/20"}`} />
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm text-white">{name}</p>
        <p className="truncate text-xs text-neutral-400">{detail}</p>
      </div>
      {children}
    </li>
  );
}
