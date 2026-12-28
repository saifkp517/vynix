import { Vector3 } from 'three';
import { Socket } from 'socket.io';

import { type Team } from '../../../../shared/teams';

export interface Player {
    // Random, new for every visit. Public: the whole room is sent it, so it must
    // never be enough to act as this player.
    playerId: string;
    room: string;
    username: string;
    position: Vector3;
    velocity: Vector3;
    health: number;
    isDead: boolean;
    // Totals of the whole visit; missing = 0.
    kills: number;
    deaths: number;
    assists?: number;
    // Points (shared/scoring.ts) and kills of the current life. Gone with it.
    score?: number;
    lifeKills?: number;
    // When it began, and the most points of any earlier life of this visit.
    lifeStartedAt?: number;
    bestLife?: number;
    // How good they are, 0 to 3, from their account's latest lives; missing for guests.
    // Sets how well the bots fight (bots.difficulty.ts).
    level?: number;
    cameraDirection: Vector3;
    isBot?: boolean;
    // Only in a room played in teams. Fixed once the match starts.
    team?: Team;
    // Row id in the accounts database; missing for guests and bots.
    accountId?: number;
    // ms timestamp of the last time this player took damage — drives
    // CombatService's regen loop (heals once 60s have passed with no hit).
    lastHitAt: number;
    // True while the player holds their shield up. A raised shield blocks
    // shots arriving within SHIELD_HALF_ARC_RAD (in 3D) of where the player aims
    // (cameraDirection), and the player can't fire while it's up.
    // Set by CombatService.setShield; dropped on death.
    shieldUp: boolean;
    // Just spawned: can't be hurt or pushed until `until`, or without limit while it
    // is missing, because they haven't moved from `at` yet. See CombatService.shieldSpawn.
    spawnShield?: { at: Vector3; until?: number };
    // Counts this player's lives, from 1. A timer set in one life must not act in the next.
    life: number;
    // When this life ended, and who ended it.
    diedAt?: number;
    killedBy?: { id: string; name: string };
    // How that life went, for the death screen.
    // Also: `record` if it beat their account's best ever, `wouldPlace` for a guest who
    // would now be on the daily leaderboard with an account.
    lastLife?: { score: number; best: number; record?: boolean; wouldPlace?: number };
    // Last time they hit someone or were hit. Leaving soon after leaves the body behind.
    lastFoughtAt?: number;
    // Last time they moved, looked around or did something. Real players only.
    lastActiveAt?: number;
    // Their connection dropped (VisitsService): the body still stands there and
    // can be killed, but nothing heals or refills.
    away?: boolean;
    // Away so long that the body is gone too. PlayersService leaves them out of
    // getAllPlayersFromRoom; their seat and this record wait for them.
    bodyGone?: boolean;
}

/** Just spawned: nothing hurts or pushes them. */
export const isSpawnShielded = ({ spawnShield }: Player, now = Date.now()): boolean =>
    !!spawnShield && (spawnShield.until === undefined || now < spawnShield.until);

export interface ShooterIdentity {
    id: string;
    username: string;
    // Bots cast from their own same-tick position, so their fireballs get no
    // latency fast-forward or lag-compensation rewind.
    isBot?: boolean;
    // The life they attacked in (Player.life): a kill that lands after it is not the next one's.
    life?: number;
    // Their side when they attacked: they may have left before it lands.
    team?: Team;
    // Caster's round-trip time, used to size the fireball's latency fast-forward
    // and the lag-compensation rewind of its direct-hit test.
    rttMs?: number;
}

export interface PlayerMap {
    [playerId: string]: Player;
}

export interface RayIntersectionResult {
    hit: boolean;
    distance: number;
}

export interface Room {
    id: string;
    players: Player[];
    vegetationPositions: any[];
    maxPlayers: number;
}

export interface Vegetation {
    type: string;
    position: [number, number, number];
    rotation: number;
    scale: number;
}

export interface PlayerSocket extends Socket {
    data: {
        // The room this socket plays in, and who it is there (Player.playerId).
        // The only record of either; both unset outside a room.
        roomId?: string;
        playerId?: string;
        joinedAt?: number;
    };
    username: string;
    // Set at matchmaking when the player is logged in.
    accountId?: number;
    // Last round-trip time the client reported with ping-check (clamped).
    rttMs?: number;
}

// Physical radius: bot obstacle avoidance and spawn resolution use this to
// keep a body from ending up inside a trunk. Matches the rendered sphere.
export const PLAYER_RADIUS = 1;

// Vertical (Y) half-height of the *hittable* capsule in
// FireballService's direct-hit test, deliberately 3x the physical/visual radius.
// Third-person aim in this game is hard enough that a hitbox matching the
// model exactly made shots feel like they never stuck; this trades vertical
// realism for shots that register, while leaving horizontal (XZ) aim at
// PLAYER_RADIUS so left/right accuracy still matters. Keep it separate from
// PLAYER_RADIUS — widening that one instead would also fatten bot obstacle
// avoidance and spawn placement, which has nothing to do with shooting.
export const PLAYER_HITBOX_RADIUS = PLAYER_RADIUS;

// Must match `playerHeight` in client/components/game-components/player/TPP.tsx —
// real clients report position.y as groundHeight + playerHeight, not raw ground height.
export const PLAYER_HEIGHT = 3;

// player.position is eye-level (see PLAYER_HEIGHT); the hittable sphere used by
// CombatService.rayIntersectsSphere is centred this far below it, at torso height.
export { PLAYER_HITBOX_Y_OFFSET } from '../../../../shared/combat';
