// Stun traps from the local player's point of view (rules in shared/traps.ts).
// Only the trap owner is told where their traps are, so this holds our own
// traps, "player stunned" alerts for victims of our traps, and
// whether we are stunned. Frame loops read with getState(); HUD pieces use hooks.
import { create } from 'zustand';
import { useEffect, useState } from 'react';

import type { TrapInfo } from '../../shared/traps';

export interface OwnTrap extends TrapInfo {
  /** Local-clock ms when it arms (can spring). */
  armedAt: number;
}

export interface StunAlert {
  victimId: string;
  name: string;
  /** Local-clock ms when the victim's stun ends. */
  until: number;
}

interface TrapsState {
  traps: OwnTrap[];
  /** Other players' traps: only their centre, drawn as a faint glow. */
  enemyTraps: { id: string; x: number; y: number; z: number }[];
  addEnemyTrap: (t: { id: string; x: number; y: number; z: number }) => void;
  removeEnemyTrap: (id: string) => void;
  alerts: StunAlert[];
  /** Local-clock ms when our own stun ends. */
  stunnedUntil: number;
  addTrap: (t: TrapInfo) => void;
  removeTrap: (id: string) => void;
  addAlert: (victimId: string, name: string, durationMs: number) => void;
  clearAlert: (victimId: string) => void;
  setStunned: (durationMs: number) => void;
  reset: () => void;
}

export const useTrapsStore = create<TrapsState>((set) => ({
  traps: [],
  enemyTraps: [],
  addEnemyTrap: (t) => set((s) => ({ enemyTraps: [...s.enemyTraps.filter((x) => x.id !== t.id), t] })),
  removeEnemyTrap: (id) => set((s) => ({ enemyTraps: s.enemyTraps.filter((t) => t.id !== id) })),
  alerts: [],
  stunnedUntil: 0,
  addTrap: (t) =>
    set((s) => ({
      traps: [...s.traps.filter((x) => x.id !== t.id), { ...t, armedAt: Date.now() + t.armsInMs }],
    })),
  removeTrap: (id) => set((s) => ({ traps: s.traps.filter((t) => t.id !== id) })),
  addAlert: (victimId, name, durationMs) => {
    const until = Date.now() + durationMs;
    set((s) => ({ alerts: [...s.alerts.filter((a) => a.victimId !== victimId), { victimId, name, until }] }));
    // Drop it when it ends, unless a newer alert for the same victim replaced it.
    setTimeout(
      () => set((s) => ({ alerts: s.alerts.filter((a) => !(a.victimId === victimId && a.until === until)) })),
      durationMs + 60,
    );
  },
  clearAlert: (victimId) => set((s) => (s.alerts.some((a) => a.victimId === victimId) ? { alerts: s.alerts.filter((a) => a.victimId !== victimId) } : s)),
  setStunned: (durationMs) => set({ stunnedUntil: durationMs > 0 ? Date.now() + durationMs : 0 }),
  reset: () => set({ traps: [], enemyTraps: [], alerts: [], stunnedUntil: 0 }),
}));

/** Re-renders every `ms` while `active`; returns the current time. */
export function useTicker(active: boolean, ms = 100): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [active, ms]);
  return now;
}
