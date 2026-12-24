// Room-wide coarse state (player roster, kill feed, spawn/match timing,
// forest drift target). Written by useArenaSocket; read by Scoreboard,
// Ground, TPP. Never per-frame-hot data — see landmine 2 in TODO-inbound.md.
import { create } from "zustand";
import { Vector3 } from "three";
import type { KillBonus } from "../../shared/scoring";
import type { Team, TeamScores } from "../../shared/teams";
import { clearKnownHealth, forgetKnownHealth, setKnownHealth } from "@/lib/playerHealth";

export interface Player {
    playerId: string;
    room: string;
    position: Vector3;
    velocity: Vector3;
    cameraDirection: Vector3;
    username: string;
    /** Only in a room played in teams. */
    team?: Team;
    isDead: boolean;
    /** Of the whole visit, like deaths and assists. */
    kills: number;
    deaths: number;
    assists?: number;
    health: number;
    /** Of the current life. */
    score?: number;
    /** Highest score of an earlier life of this visit. */
    bestLife?: number;
}

export interface MatchTiming {
    startTime: number;
    duration: number;
}

export interface KillFeedItem {
    id: string;
    killerId: string;
    victimId: string;
    killerName: string;
    victimName: string;
    timestamp: number;
    bonuses?: KillBonus[];
    assisterNames?: string[];
}

/** A real player joined or left the match. */
export interface RoomNotice {
    id: number;
    name: string;
    joined: boolean;
}

const MAX_KILL_FEED_ITEMS = 8;
const MAX_NOTICES = 3;
const NOTICE_MS = 4000;
let nextNoticeId = 1;

interface RoomStore {
    roomId: string;
    setRoomId: (roomId: string) => void;
    spawnPoint: Vector3;
    setSpawnPoint: (spawnPoint: Vector3) => void;
    players: Player[];
    getPlayer: (playerId: string) => Player | undefined;
    setPlayers: (list: Player[]) => void;
    addPlayers: (player: Player[]) => void;
    updatePlayer: (id: string, updatedData: Partial<Player>) => void;
    removePlayer: (id: string) => void;
    // 'gameStarted' fires on the lobby page, before GameInfo mounts in
    // /forest/[id] — stash it here so it survives the route change.
    matchTiming: MatchTiming | null;
    setMatchTiming: (matchTiming: MatchTiming) => void;
    /** Points per team; null unless the match is played in teams. */
    teamScores: TeamScores | null;
    setTeamScores: (scores: TeamScores | null) => void;
    // Server-pushed target for the drifting forest mesh ('updateForest').
    // Low-frequency; Ground lerps toward it.
    forestTarget: [number, number, number];
    setForestTarget: (pos: [number, number, number]) => void;
    // Recent kills for Scoreboard's kill-feed panel ('playerDead'). Capped at
    // MAX_KILL_FEED_ITEMS; stale entries are dropped by pruneKillFeed.
    killFeed: KillFeedItem[];
    addKillFeedItem: (item: KillFeedItem) => void;
    pruneKillFeed: (maxAgeMs: number) => void;
    /** On screen now, oldest first; each removes itself after NOTICE_MS. */
    notices: RoomNotice[];
    addNotice: (name: string, joined: boolean) => void;
}

export const useRoomStore = create<RoomStore>((set) => ({
    roomId: "",
    setRoomId: (roomId) => set({ roomId }),
    spawnPoint: new Vector3(0, 0, 0),
    setSpawnPoint: (spawnPoint) => set({ spawnPoint }),
    matchTiming: null,
    setMatchTiming: (matchTiming) => set({ matchTiming }),
    teamScores: null,
    setTeamScores: (teamScores) => set({ teamScores }),
    forestTarget: [0, 0, 0],
    setForestTarget: (pos) => set({ forestTarget: pos }),
    killFeed: [] as KillFeedItem[],
    addKillFeedItem: (item) =>
        set((state) => ({ killFeed: [item, ...state.killFeed].slice(0, MAX_KILL_FEED_ITEMS) })),
    pruneKillFeed: (maxAgeMs) =>
        set((state) => ({
            killFeed: state.killFeed.filter((item) => Date.now() - item.timestamp < maxAgeMs),
        })),
    notices: [],
    addNotice: (name, joined) => {
        const id = nextNoticeId++;
        set((state) => ({ notices: [...state.notices, { id, name, joined }].slice(-MAX_NOTICES) }));
        setTimeout(() => set((state) => ({ notices: state.notices.filter((n) => n.id !== id) })), NOTICE_MS);
    },
    players: [] as Player[],
    getPlayer: (id: string): Player | undefined => {
        return useRoomStore.getState().players.find((p: Player) => p.playerId === id);
    },
    setPlayers: (list) => {
        // The roster carries everyone's real health, any stack included.
        clearKnownHealth();
        for (const p of list) setKnownHealth(p.playerId, p.health);
        set({ players: list });
    },
    addPlayers: (newPlayers) => {
        const have = useRoomStore.getState().players;
        for (const p of newPlayers) {
            if (!have.some((q) => q.playerId === p.playerId)) setKnownHealth(p.playerId, p.health ?? 100);
        }
        set((state) => {
            const combined = [...state.players, ...newPlayers];
            const unique = combined.filter(
                (player, index, self) =>
                    index === self.findIndex((p) => p.playerId === player.playerId)
            );
            return { players: unique };
        });
    },
    updatePlayer: (id: string, updatedData: Partial<Player>) => {
        set((state) => {
            const players = state.players.map((player) =>
                player.playerId === id ? { ...player, ...updatedData } : player
            );
            return { players };
        });
    },
    removePlayer: (id) => {
        forgetKnownHealth(id);
        set((state) => ({ players: state.players.filter((p) => p.playerId !== id) }));
    },
}));
