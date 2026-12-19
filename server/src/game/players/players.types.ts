import { Vector3 } from 'three';
import { Socket } from 'socket.io';

export interface Player {
    socketId: string;
    room: string;
    username: string;
    position: Vector3;
    velocity: Vector3;
    health: number;
    isDead: boolean;
    kills: number;
    deaths: number;
    cameraDirection: Vector3;
    isBot?: boolean;
    // ms timestamp of the last time this player took damage — drives
    // CombatService's regen loop (heals once 60s have passed with no hit).
    lastHitAt: number;
    // True while the player holds their shield up. A raised shield blocks
    // shots arriving within SHIELD_HALF_ARC_RAD of where the player faces
    // (cameraDirection), and the player can't fire while it's up.
    // Set by CombatService.setShield; dropped on death.
    shieldUp: boolean;
}

export interface ShooterIdentity {
    id: string;
    username: string;
    // Bots fire with a same-tick ray already built from their current
    // position, so their shots skip CombatService's lag-compensation rewind.
    isBot?: boolean;
    // Shooter's round-trip time, used to size the lag-compensation rewind.
    rttMs?: number;
}

export interface PlayerMap {
    [socketId: string]: Player;
}

export interface ShootObject {
    // Camera-based aim ray — authoritative for hit detection. Never rendered.
    rayOrigin: { x: number; y: number; z: number };
    rayDirection: { x: number; y: number; z: number };
    // Barrel position — cosmetic only, broadcast to other clients so their
    // tracer/impact visuals originate from the gun instead of the camera.
    muzzleOrigin: { x: number; y: number; z: number };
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
    username: string;
    // Last round-trip time the client reported with ping-check (clamped).
    rttMs?: number;
    // Server-side mirror of the client's gun (see GunGuard in the gateway).
    gun?: { ammo: number; reloadDoneAt: number; tokens: number; lastRefill: number };
}

// Physical radius: bot obstacle avoidance and spawn resolution use this to
// keep a body from ending up inside a trunk. Matches the rendered sphere.
export const PLAYER_RADIUS = 1;

// Vertical (Y) half-height of the *hittable* capsule in
// CombatService.handleShoot, deliberately 3x the physical/visual radius.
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
export const PLAYER_HITBOX_Y_OFFSET = 1.5;
