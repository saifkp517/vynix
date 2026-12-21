"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useFriendsStore } from "@/hooks/useFriendsStore";
import { errorText, lobbyRequest, type Friend } from "@/lib/lobby";
import { INPUT, LobbyDialog, PRIMARY, SMALL } from "./LobbyDialog";

export function FriendsDialog({
  open,
  onClose,
  onJoin,
}: {
  open: boolean;
  onClose: () => void;
  onJoin: (roomId: string) => Promise<void>;
}) {
  return (
    <LobbyDialog open={open} title="Friends" onClose={onClose}>
      <FriendsPanel onJoin={onJoin} />
    </LobbyDialog>
  );
}

const statusOf = (f: Friend) =>
  f.room
    ? `Hosting room ${f.room.roomId} · ${f.room.playerCount}/${f.room.maxPlayers}`
    : f.playing
      ? "In a match"
      : f.online
        ? "Online"
        : "Offline";

function FriendsPanel({ onJoin }: { onJoin: (roomId: string) => Promise<void> }) {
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
    if (await run(async () => { await lobbyRequest("friends:add", { username: name }); await refresh(); })) setName("");
  };

  // Joinable first, then online, then the rest (already alphabetical).
  const rank = (f: Friend) => (f.room ? 0 : f.online ? 1 : 2);
  const sorted = [...friends].sort((a, b) => rank(a) - rank(b));

  return (
    <div className="space-y-5">
      <form onSubmit={add} className="flex gap-2">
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
          className={INPUT}
        />
        <button type="submit" disabled={busy || !name.trim()} className={`${PRIMARY} shrink-0 px-5`}>Add</button>
      </form>
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}

      {incoming.length > 0 && (
        <Section title="Requests">
          {incoming.map((p) => (
            <Row key={p.id} name={p.username} detail="Wants to be friends">
              <button type="button" disabled={busy} onClick={() => act("friends:accept", p.id)} className={SMALL}>Accept</button>
              <button type="button" disabled={busy} onClick={() => act("friends:remove", p.id)} className={SMALL}>Decline</button>
            </Row>
          ))}
        </Section>
      )}

      <Section title="Your friends">
        {sorted.length === 0 && (
          <p className="text-xs text-neutral-400">
            {loaded ? "No friends yet. Add someone by their username." : "Loading…"}
          </p>
        )}
        {sorted.map((f) => (
          <Row key={f.id} name={f.username} detail={statusOf(f)} online={f.online}>
            {confirming === f.id ? (
              <>
                <button type="button" disabled={busy} onClick={() => act("friends:remove", f.id)} className={`${SMALL} text-red-300`}>Remove</button>
                <button type="button" onClick={() => setConfirming(null)} className={SMALL}>Keep</button>
              </>
            ) : (
              <>
                {f.room && (
                  <button type="button" disabled={busy} onClick={() => run(() => onJoin(f.room!.roomId))} className={SMALL}>Join</button>
                )}
                <button
                  type="button"
                  aria-label={`Remove ${f.username}`}
                  onClick={() => setConfirming(f.id)}
                  className={SMALL}
                >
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
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-medium text-neutral-400">{title}</h3>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

function Row({ name, detail, online, children }: { name: string; detail: string; online?: boolean; children: ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm text-white">{name}</p>
        <p className={`truncate text-[11px] ${online ? "text-emerald-300" : "text-neutral-400"}`}>{detail}</p>
      </div>
      {children}
    </div>
  );
}
