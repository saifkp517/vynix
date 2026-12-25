"use client";

import { X } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";

import { Screen } from "@/components/menu/Frame";
import { Button, ListRow, Notice, Panel, TextField } from "@/components/ui";
import { useFriendsStore } from "@/hooks/useFriendsStore";
import { errorText, lobbyRequest, type Friend } from "@/lib/lobby";

const statusOf = (f: Friend) =>
  f.room
    ? `Hosting room ${f.room.roomId} · ${f.room.playerCount}/${f.room.maxPlayers}`
    : f.playing
      ? "Playing"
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
      notice={error && <Notice tone="error">{error}</Notice>}
      bar={
        <>
          <Button variant="secondary" onClick={onBack}>Back</Button>
          <form onSubmit={add} className="flex min-w-0 flex-1 gap-2">
            <TextField
              label="Username to add"
              hideLabel
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Add by username"
              maxLength={16}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              className="sm:w-64"
            />
            <Button type="submit" disabled={busy || !name.trim()}>Add</Button>
          </form>
        </>
      }
    >
      <div className="mx-auto flex w-full max-w-lg flex-col gap-3 sm:my-auto short:gap-2">
        {incoming.length > 0 && (
          <Section title="Requests">
            {incoming.map((p) => (
              <ListRow key={p.id} name={p.username} status="Wants to be friends">
                <Button size="sm" disabled={busy} onClick={() => act("friends:accept", p.id)}>Accept</Button>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => act("friends:remove", p.id)}>Decline</Button>
              </ListRow>
            ))}
          </Section>
        )}

        <Section title="Your friends">
          {sorted.length === 0 && (
            <li className="py-3 text-moon-mute">
              {loaded ? "No friends yet. Add someone by their username." : "Loading…"}
            </li>
          )}
          {sorted.map((f) => (
            <ListRow key={f.id} name={f.username} status={statusOf(f)} online={f.online}>
              {confirming === f.id ? (
                <>
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => act("friends:remove", f.id)}>Remove</Button>
                  <Button size="sm" variant="secondary" autoFocus onClick={() => setConfirming(null)}>Keep</Button>
                </>
              ) : (
                <>
                  {f.room && (
                    <Button size="sm" disabled={busy} onClick={() => run(() => onJoin(f.room!.roomId))}>Join</Button>
                  )}
                  <button type="button" aria-label={`Remove ${f.username}`} onClick={() => setConfirming(f.id)} className="flex size-11 cursor-pointer items-center justify-center rounded-moon text-moon-mute moon-focus hover:text-moon-white">
                    <X aria-hidden strokeWidth={1.5} className="size-4" />
                  </button>
                </>
              )}
            </ListRow>
          ))}
        </Section>

        {outgoing.length > 0 && (
          <Section title="Sent">
            {outgoing.map((p) => (
              <ListRow key={p.id} name={p.username} status="Waiting for them to accept">
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => act("friends:remove", p.id)}>Cancel</Button>
              </ListRow>
            ))}
          </Section>
        )}
      </div>
    </Screen>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Panel title={title}>
      <ul>{children}</ul>
    </Panel>
  );
}
