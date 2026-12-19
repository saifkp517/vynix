// Local player's HUD/combat state (ammo, shield, health, chat,
// hit-flash trigger). Written by useArenaSocket and Gun.tsx; read by GameInfo.
import { create } from 'zustand';

export interface ChatMessage {
    id: string;
    playerName: string;
    message: string;
    timestamp: Date;
}

interface GameInfoStateType {
    roomId: string | null;
    userid: string | null;
    ammo: number;
    shootBullet: () => void;
    resetAmmo: (maxAmmo: number) => void;
    kills: number;
    setKills: (kills: number) => void;
    // True while the local player holds their shield up (right mouse held).
    // Set optimistically by TPP the moment the button goes down, so the gun
    // stops firing immediately rather than waiting on the server round trip.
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
    killerName: string | null;
    setKillerName: (killerName: string | null) => void;

    // Bumped on every 'hit' the local player takes, alongside health. GameInfo
    // watches this to spawn its screen-flash effect — a plain trigger ref
    // wouldn't cause it to re-render, and unlike HitImpact, GameInfo has no
    // per-frame loop to poll one.
    hitSeq: number;
    lastHitRayOrigin: { x: number; y: number; z: number } | null;
    triggerHit: (rayOrigin: { x: number; y: number; z: number }) => void;

    chatMessages: ChatMessage[];
    addChatMessage: (message: ChatMessage) => void;
}

export const useGameInfoStore = create<GameInfoStateType>((set) => ({
  roomId: null,
  userid: null,
  ammo: 0,
  shootBullet: () =>
  set((state) => ({
    ammo: state.ammo > 0 ? state.ammo - 1 : 0,
  })),
  resetAmmo: (maxAmmo: number) => set({ ammo: maxAmmo }),
  kills: 0,
  setKills: (kills) => set({ kills }),
  shieldUp: false,
  setShieldUp: (shieldUp) => set({ shieldUp }),
  blockSeq: 0,
  bumpBlockSeq: () => set((s) => ({ blockSeq: s.blockSeq + 1 })),

  health: 100,
  setHealth: (health) => set({ health }),
  killerName: null,
  setKillerName: (killerName) => set({ killerName }),

  hitSeq: 0,
  lastHitRayOrigin: null,
  triggerHit: (rayOrigin) =>
    set((state) => ({ hitSeq: state.hitSeq + 1, lastHitRayOrigin: rayOrigin })),

  chatMessages: [],
  addChatMessage: (message) =>
    set((state) => ({ chatMessages: [...state.chatMessages, message] })),
}));
