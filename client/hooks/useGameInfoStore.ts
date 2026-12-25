// Local player's HUD/combat state (shield, health, hit-flash trigger).
// Written by useArenaSocket and TPP; read by GameInfo.
import { create } from 'zustand';

export interface LifeResult {
    score: number;
    best: number;
    /** Beat the best their account ever had. */
    record?: boolean;
    /** A guest's: the place on today's leaderboard it would have with an account. */
    wouldPlace?: number;
}

interface GameInfoStateType {
    roomId: string | null;
    userid: string | null;
    kills: number;
    setKills: (kills: number) => void;
    // True while the local player holds their shield up (right mouse held).
    // Set optimistically by TPP the moment the button goes down, so casting
    // stops immediately rather than waiting on the server round trip.
    shieldUp: boolean;
    setShieldUp: (shieldUp: boolean) => void;
    // Bumped when the server reports a shot blocked by our shield ('hitBlocked');
    // the shield arc flashes on change.
    blockSeq: number;
    bumpBlockSeq: () => void;

    // Local player's HUD state, pushed here by useArenaSocket ('hit',
    // 'healthRegen', 'playerRespawned', 'playerDead').
    // GameInfo reads these instead of listening to the socket directly.
    health: number;
    setHealth: (health: number) => void;
    /** We are dead; `respawnAt` is when we are due back (Date.now()), if known. */
    dead: boolean;
    respawnAt: number | null;
    setDead: (dead: boolean, respawnAt?: number | null) => void;
    killerName: string | null;
    setKillerName: (killerName: string | null) => void;

    // The life that just ended, and the best of this visit with it.
    lastLife: LifeResult | null;
    setLastLife: (lastLife: LifeResult | null) => void;

    // Bumped on every 'hit' the local player takes, alongside health. GameInfo
    // watches this to spawn its screen-flash effect — a plain trigger ref
    // wouldn't cause it to re-render, and unlike HitImpact, GameInfo has no
    // per-frame loop to poll one.
    hitSeq: number;
    lastHitRayOrigin: { x: number; y: number; z: number } | null;
    triggerHit: (rayOrigin: { x: number; y: number; z: number }) => void;
}

export const useGameInfoStore = create<GameInfoStateType>((set) => ({
  roomId: null,
  userid: null,
  kills: 0,
  setKills: (kills) => set({ kills }),
  shieldUp: false,
  setShieldUp: (shieldUp) => set({ shieldUp }),
  blockSeq: 0,
  bumpBlockSeq: () => set((s) => ({ blockSeq: s.blockSeq + 1 })),

  health: 100,
  setHealth: (health) => set({ health }),
  dead: false,
  respawnAt: null,
  setDead: (dead, respawnAt = null) => set({ dead, respawnAt }),
  killerName: null,
  setKillerName: (killerName) => set({ killerName }),
  lastLife: null,
  setLastLife: (lastLife) => set({ lastLife }),

  hitSeq: 0,
  lastHitRayOrigin: null,
  triggerHit: (rayOrigin) =>
    set((state) => ({ hitSeq: state.hitSeq + 1, lastHitRayOrigin: rayOrigin })),
}));
