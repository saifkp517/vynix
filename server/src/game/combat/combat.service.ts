import { Injectable } from '@nestjs/common';
import { Vector3 } from 'three';
import { Server } from 'socket.io';
// Shot diagnostics (disabled) — see the block below.
// import { appendFileSync } from 'fs';
// import { join } from 'path';

import { RedisService } from '../redis/redis.service';
import { PlayersService } from '../players/players.service';
import { PhysicsService } from '../physics/physics.service';
import {
  type ShooterIdentity,
  type ShootObject,
  PLAYER_HITBOX_RADIUS,
  PLAYER_HITBOX_Y_OFFSET,
  PLAYER_RADIUS,
} from '../players/players.types';

const DAMAGE_PER_HIT = 10;
const RESPAWN_DELAY_MS = 5000;

// ─── SHOT DIAGNOSTICS (disabled) ──────────────────────────────────────────
// Per-shot hit-detection tracing, written as one JSON object per line (JSONL)
// to server/shot-debug.log. This is what identified both interval bugs — the
// player capsule and the tree trunk — by showing shots whose ray demonstrably
// passed through the target still scoring as misses.
//
// To re-enable: uncomment the fs/path imports above, this block, the three
// blocks in handleShoot, and PhysicsService.describeOcclusion. Then analyse
// with the miss decomposition (`missHorizontal`/`missVertical` vs the capsule
// dimensions) and the verdict counts.
//
// Left off by default: it costs a synchronous disk write per shot on the hot
// path, and the file grows without bound.
//
// const SHOT_DEBUG_LOG = join(process.cwd(), 'shot-debug.log');
// let shotDebugAnnounced = false;
// let shotSeq = 0;
//
// function shotDebugWrite(record: unknown): void {
//   try {
//     if (!shotDebugAnnounced) {
//       shotDebugAnnounced = true;
//       console.log(`[ShotDebug] writing per-shot diagnostics to ${SHOT_DEBUG_LOG}`);
//     }
//     appendFileSync(SHOT_DEBUG_LOG, JSON.stringify(record) + '\n');
//   } catch (err) {
//     // Diagnostics must never break shooting.
//     console.error('[ShotDebug] write failed:', (err as Error).message);
//   }
// }
//
// const r3 = (n: number) => Math.round(n * 1000) / 1000;
// const v3 = (v: { x: number; y: number; z: number }) => ({ x: r3(v.x), y: r3(v.y), z: r3(v.z) });

// Lag compensation: a real shooter's shot is tested against where the target
// actually was ~this long ago (per PhysicsService's position history), not
// where the target is right now — closing the gap between what the shooter
// saw on their screen and what the server hit-tests against. Bots skip this
// entirely: a bot's ray is built from the same-tick position it fires with,
// so there's no client-render lag to compensate for.
// Rewind = the shooter's round trip (their view of others is about half of
// it old, plus the shot's own trip in) + the client's remote-player smoothing,
// capped so high-ping players can't shoot people far behind cover.
const SHOT_REWIND_SMOOTHING_MS = 100;
const SHOT_REWIND_DEFAULT_RTT_MS = 100; // until the first ping report arrives
const SHOT_REWIND_MAX_MS = 250;

// Regen: once a real player has gone this long without taking a hit, heal
// them 1hp/100ms (10hp/sec) until back to full health, so it reads as a
// smooth climb rather than a stepped one. Reset by any hit (see `lastHitAt`
// stamp in handleShoot). Each tick emits twice: a targeted `healthRegen`
// (server.to a single socket, drives that player's own HUD) plus a roomwide
// `playerHealthChanged` (drives everyone else's health-bar overlay for that
// player). Cost is bounded by how many real players are actively mid-heal
// at once, not room size — but at 10 ticks/sec per healer, each now fanned
// out to every socket in the room, this is the priciest event in the
// codebase; if that ever matters (many concurrent healers), switch to one
// `healthRegenStart` event + client-side local tween instead of ticking the
// network every 100ms.
const REGEN_IDLE_MS = 10_000;
const REGEN_TICK_MS = 100;
const REGEN_AMOUNT = 1;
const MAX_HEALTH = 100;

// Shield: held up for as long as the player wants, no timer or cooldown.
// It covers an arc in front of the player — shots arriving from within
// SHIELD_HALF_ARC_RAD of their facing direction are blocked, anything from
// the sides or behind still lands. The cost is that a shielded player can't
// fire; that's enforced here too, not just client-side.
const SHIELD_HALF_ARC_RAD = Math.PI / 3; // 120° total
const SHIELD_MIN_DOT = Math.cos(SHIELD_HALF_ARC_RAD);

/**
 * Whether a shot from `shotOrigin` hits the front of a shield held by a
 * player at `targetPos` facing `facing`. Compared on the ground plane, so
 * looking up or down doesn't shrink the arc.
 */
function shieldBlocks(targetPos: Vector3, facing: Vector3, shotOrigin: Vector3): boolean {
  const fx = facing.x;
  const fz = facing.z;
  const fLen = Math.hypot(fx, fz);
  const tx = shotOrigin.x - targetPos.x;
  const tz = shotOrigin.z - targetPos.z;
  const tLen = Math.hypot(tx, tz);
  if (fLen < 1e-6 || tLen < 1e-6) return true; // no usable direction — give the shield the benefit
  return (fx * tx + fz * tz) / (fLen * tLen) >= SHIELD_MIN_DOT;
}

@Injectable()
export class CombatService {
  private readonly regenIntervals = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly redisService: RedisService,
    private readonly playersService: PlayersService,
    private readonly physicsService: PhysicsService,
  ) {}

  private playerKey(roomId: string, socketId: string) {
    return `player:${roomId}:${socketId}`;
  }

  /** Starts this room's regen tick. No-op if already running. */
  startRegen(roomId: string, server: Server): void {
    if (this.regenIntervals.has(roomId)) return;

    const interval = setInterval(() => {
      this.tickRegen(roomId, server).catch((err) =>
        console.error(`[Regen] tickRegen(${roomId}) threw:`, err),
      );
    }, REGEN_TICK_MS);

    this.regenIntervals.set(roomId, interval);
  }

  stopRegen(roomId: string): void {
    const interval = this.regenIntervals.get(roomId);
    if (interval) {
      clearInterval(interval);
      this.regenIntervals.delete(roomId);
    }
  }

  private async tickRegen(roomId: string, server: Server): Promise<void> {
    const players = await this.playersService.getAllPlayersFromRoom(roomId);
    const now = Date.now();

    for (const [playerId, player] of Object.entries(players)) {
      // Bots don't regen — only real players should visibly heal over time.
      if (player.isBot || player.isDead) continue;
      if (player.health >= MAX_HEALTH) continue;
      if (now - player.lastHitAt < REGEN_IDLE_MS) continue;

      const key = this.playerKey(roomId, playerId);
      const newHealth = Math.min(
        MAX_HEALTH,
        await this.redisService.hIncrBy(key, 'health', REGEN_AMOUNT),
      );

      server.to(playerId).emit('healthRegen', { id: playerId, health: newHealth });
      // Roomwide copy so everyone's health-bar overlay for this player
      // ticks up too, not just their own HUD.
      server.to(roomId).emit('playerHealthChanged', { id: playerId, health: newHealth });
    }
  }

  /**
   * Raises or lowers a player's shield. Broadcasts `shieldChanged` roomwide
   * so every client (the holder included) renders the arc. Dead players
   * can't raise it.
   */
  async setShield(
    roomId: string,
    playerId: string,
    up: boolean,
    server: Server,
  ): Promise<void> {
    const player = await this.playersService.getPlayerFromRoom(roomId, playerId);
    if (!player) return;
    if (up && player.isDead) return;
    if (player.shieldUp === up) return;

    await this.redisService.hSet(this.playerKey(roomId, playerId), {
      shieldUp: up ? 'true' : 'false',
    });
    server.to(roomId).emit('shieldChanged', { id: playerId, up });
  }

  async handleShoot(
    shooter: ShooterIdentity,
    roomId: string,
    shootObject: ShootObject,
    server: Server,
  ): Promise<void> {
    const rayOrigin = new Vector3(
      shootObject.rayOrigin.x,
      shootObject.rayOrigin.y,
      shootObject.rayOrigin.z,
    );
    const rayDirection = new Vector3(
      shootObject.rayDirection.x,
      shootObject.rayDirection.y,
      shootObject.rayDirection.z,
    ).normalize();

    // Cosmetic-only origin for other clients' tracers/muzzle flash — the
    // aim ray above is camera-based and must never be rendered, or remote
    // shots would visibly originate from above the shooter's head.
    const muzzleOrigin = new Vector3(
      shootObject.muzzleOrigin.x,
      shootObject.muzzleOrigin.y,
      shootObject.muzzleOrigin.z,
    );

    const players = await this.playersService.getAllPlayersFromRoom(roomId);
    // Shield up means no shooting. Drop the shot before anyone sees it.
    if (players[shooter.id]?.shieldUp) return;

    // BUG-04 fix: broadcast playerShot once before the per-player loop
    const cellKey = this.physicsService.getCellKey(roomId, rayOrigin);
    const nearbyIds = this.physicsService.getNearbySocketIds(
      roomId,
      shooter.id,
      cellKey,
    );
    for (const id of nearbyIds) {
      server.to(id).emit('playerShot', {
        id: shooter.id,
        rayOrigin: muzzleOrigin,
        rayDirection,
      });
    }

    // Bots build their ray from the same tick's position, so there's no
    // render lag on their end to compensate for — only rewind for shots
    // fired by real clients.
    const rewindMs = Math.min(
      SHOT_REWIND_MAX_MS,
      (shooter.rttMs ?? SHOT_REWIND_DEFAULT_RTT_MS) + SHOT_REWIND_SMOOTHING_MS,
    );
    const rewindTo = shooter.isBot ? null : Date.now() - rewindMs;

    // ── SHOT DIAGNOSTICS (disabled) ──
    // Uncomment this, the block at the top of the file, the per-candidate
    // block below, the write after the loop, and PhysicsService.describeOcclusion
    // to log every shot to shot-debug.log as JSONL. This is what found the
    // capsule and trunk interval bugs; keep it handy for the next hit-detection
    // question. Costs a synchronous disk write per shot, so leave it off in
    // production.
    // const shotId = ++shotSeq;
    // const shooterBody = players[shooter.id]?.position;
    // const debugCandidates: unknown[] = [];

    // A bullet stops at the first player it reaches: collect every player the
    // ray passes through (unblocked), then damage only the nearest.
    let nearest: { playerId: string; player: (typeof players)[string]; distance: number } | null = null;
    for (const [playerId, player] of Object.entries(players)) {
      // BUG-05 fix: compare socketId to socketId, not socketId to userId
      if (playerId === shooter.id) continue;
      // Corpses don't take damage, trigger hit reactions or give hitmarkers.
      if (player.isDead) continue;

      // Hit-test against where the target actually was at shot-time, not
      // their current position, so the shooter's screen and the server's
      // hit-scan agree — falls back to the live position if no history is
      // buffered yet (e.g. target just spawned).
      const hitTestPosition =
        (rewindTo !== null && this.physicsService.getPositionAt(playerId, rewindTo)) ||
        player.position;

      const playerCenter = new Vector3(
        hitTestPosition.x,
        hitTestPosition.y - PLAYER_HITBOX_Y_OFFSET,
        hitTestPosition.z,
      );

      // Vertical capsule, not a sphere: horizontal (XZ) aim still has to be
      // accurate to PLAYER_RADIUS, but vertical aim gets the generous
      // PLAYER_HITBOX_RADIUS forgiveness — see PLAYER_HITBOX_RADIUS's comment.
      const { hit, distance } = this.physicsService.rayIntersectsVerticalCapsule(
        rayOrigin,
        rayDirection,
        playerCenter,
        PLAYER_RADIUS,
        PLAYER_HITBOX_RADIUS,
      );

      if (!hit) continue;

      if (this.physicsService.isPathOccluded(rayOrigin, rayDirection, distance)) {
        continue;
      }

      // ── SHOT DIAGNOSTICS (disabled) ──
      // Re-enable by moving this above the two `continue`s over it, so misses
      // and occlusion vetoes get recorded too rather than only landed hits.
      //
      // `missHorizontal`/`missVertical` decompose how far the ray passed from
      // the target's centre at closest approach. That split is what identified
      // the capsule bug: shots with both values well inside the hitbox were
      // still scoring as misses, which pointed at the test rather than the aim.
      // `occlusionFromBody` re-runs the veto along the path the bullet actually
      // travels (shooter's body to the impact point) — disagreeing with
      // `occlusionFromCamera` would mean the veto is an artefact of measuring
      // from the camera, which trails behind and above the body.
      //
      // const toCenter = playerCenter.clone().sub(rayOrigin);
      // const alongRay = toCenter.dot(rayDirection);
      // const closestPoint = rayOrigin.clone().addScaledVector(rayDirection, alongRay);
      // const missVec = playerCenter.clone().sub(closestPoint);
      // const missHorizontal = Math.hypot(missVec.x, missVec.z);
      // const missVertical = missVec.y;
      // const rangeToTarget = toCenter.length();
      //
      // const occlusionSpan = hit ? distance : Math.max(alongRay, 0);
      // const occluded = this.physicsService.isPathOccluded(rayOrigin, rayDirection, occlusionSpan);
      // let occlusionFromCamera: unknown = null;
      // let occlusionFromBody: unknown = null;
      // if (occluded) {
      //   occlusionFromCamera = this.physicsService.describeOcclusion(
      //     rayOrigin, rayDirection, occlusionSpan,
      //   );
      //   if (shooterBody) {
      //     const impact = rayOrigin.clone().addScaledVector(rayDirection, occlusionSpan);
      //     const body = new Vector3(shooterBody.x, shooterBody.y, shooterBody.z);
      //     const toImpact = impact.clone().sub(body);
      //     const bodyDist = toImpact.length();
      //     if (bodyDist > 1e-6) {
      //       occlusionFromBody = this.physicsService.describeOcclusion(
      //         body, toImpact.clone().normalize(), bodyDist,
      //       );
      //     }
      //   }
      // }
      //
      // debugCandidates.push({
      //   occlusionFromCamera,
      //   occlusionFromBody,
      //   targetId: playerId,
      //   isBot: player.isBot ?? null,
      //   rewound: rewindTo !== null && hitTestPosition !== player.position,
      //   livePos: v3(player.position),
      //   hitTestPos: v3(hitTestPosition),
      //   playerCenter: v3(playerCenter),
      //   rangeToTarget: r3(rangeToTarget),
      //   missHorizontal: r3(missHorizontal),
      //   missVertical: r3(missVertical),
      //   capsuleXZ: PLAYER_RADIUS,
      //   capsuleYHalf: PLAYER_HITBOX_RADIUS,
      //   hit,
      //   distance: r3(distance),
      //   occluded,
      //   verdict: !hit ? 'MISS_CAPSULE' : occluded ? 'VETOED_BY_OCCLUSION' : 'HIT',
      // });

      if (!nearest || distance < nearest.distance) nearest = { playerId, player, distance };
    }

    if (nearest) {
      const { playerId, player } = nearest;
      if (player.shieldUp && shieldBlocks(player.position, player.cameraDirection, rayOrigin)) {
        // Shot connects but does nothing — let the client show a "blocked"
        // spark instead of blood so it doesn't look like the bullet vanished.
        server.to(playerId).emit('hitBlocked', { rayOrigin });
        return;
      }

      const key = this.playerKey(roomId, playerId);
      const newHealth = Math.max(
        0,
        await this.redisService.hIncrBy(key, 'health', -DAMAGE_PER_HIT),
      );
      // Reset the regen clock — any hit, even a non-lethal one, restarts the
      // 60s idle window before health starts climbing back up.
      await this.redisService.hSet(key, { lastHitAt: String(Date.now()) });

      // Health is authoritative from here on — the client used to guess its
      // own post-hit health by subtracting a hardcoded amount locally, which
      // drifted from Redis truth the moment a 'hit' event was dropped,
      // reordered, or DAMAGE_PER_HIT changed. Sending the real number closes
      // that gap the same way opponent positions already get corrected
      // toward server snapshots instead of purely dead-reckoned.
      server.to(playerId).emit('hit', { rayOrigin, health: newHealth });
      server.to(roomId).emit('playerHitReaction', { targetId: playerId });
      // Roomwide so everyone's health-bar overlay for this player stays in
      // sync — the targeted 'hit' above only reaches the victim themselves.
      server.to(roomId).emit('playerHealthChanged', { id: playerId, health: newHealth });
      // Confirms the shot to the shooter — drives the crosshair hit-marker,
      // replacing the old client-side speculative prediction.
      server.to(shooter.id).emit('youHit', { targetId: playerId });

      if (newHealth > 0) return;

      // Health reached zero — attempt to claim the kill atomically
      await this.tryKill({
        key,
        roomId,
        playerId,
        player,
        shooter,
        server,
      });
    }

    // ── SHOT DIAGNOSTICS (disabled) ──
    // One JSONL record per shot. `rayOriginVsBody` is the camera-vs-body
    // question in one number: how far the ray's start point sits from the
    // shooter's own body (third person trails it ~6 back and ~3 up). That
    // matters because occlusion is still measured from the camera, so a large
    // value here means vetoes can come from cover that is behind the player
    // rather than between them and the target.
    //
    // shotDebugWrite({
    //   t: new Date().toISOString(),
    //   shotId,
    //   shooterId: shooter.id,
    //   shooterIsBot: shooter.isBot ?? false,
    //   rayOrigin: v3(rayOrigin),
    //   rayDirection: v3(rayDirection),
    //   muzzleOrigin: v3(muzzleOrigin),
    //   shooterBody: shooterBody ? v3(shooterBody) : null,
    //   rayOriginVsBody: shooterBody
    //     ? {
    //         dx: r3(rayOrigin.x - shooterBody.x),
    //         dy: r3(rayOrigin.y - shooterBody.y),
    //         dz: r3(rayOrigin.z - shooterBody.z),
    //         dist: r3(rayOrigin.distanceTo(new Vector3(shooterBody.x, shooterBody.y, shooterBody.z))),
    //       }
    //     : null,
    //   rewindMs: rewindTo === null ? null : rewindMs,
    //   candidateCount: debugCandidates.length,
    //   candidates: debugCandidates,
    // });
  }

  private async tryKill({
    key,
    roomId,
    playerId,
    player,
    shooter,
    server,
  }: {
    key: string;
    roomId: string;
    playerId: string;
    player: { username: string };
    shooter: ShooterIdentity;
    server: Server;
  }): Promise<void> {
    const MAX_RETRIES = 3;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      await this.redisService.watch(key);

      const isDeadStr = await this.redisService.hGet(key, 'isDead');

      if (isDeadStr === 'true') {
        await this.redisService.unwatch();
        return; // another concurrent shot already claimed the kill
      }

      // Mark dead and increment shooter's kill + victim's death in one transaction
      const multi = this.redisService.multi();
      multi.hset(key, 'isDead', 'true');
      multi.hset(key, 'shieldUp', 'false');
      multi.hincrby(
        this.playerKey(roomId, shooter.id),
        'kills',
        1,
      );
      multi.hincrby(key, 'deaths', 1);

      const result = await multi.exec();

      if (result === null) {
        // WATCH was triggered — another write won the race; retry
        continue;
      }

      // This caller won — emit death events. Deliberately NOT removing the
      // victim from the spatial grid here: grid membership only drives
      // playerMoved broadcast fan-out (see PhysicsService.getNearbySocketIds),
      // not hit detection, and removing them stops the killer's movement
      // updates from reaching the corpse — freezing KillCam on the client
      // mid-chase. Leaving their stale grid entry in place keeps them
      // receiving nearby updates until they move again post-respawn, at
      // which point updatePlayerCell relocates/refreshes it naturally.

      server.to(playerId).emit('youDied', { message: 'You are dead!' });
      server.to(roomId).emit('playerDead', {
        killerSocketId: shooter.id,
        victimSocketId: playerId,
        killerName: shooter.username,
        victimName: player.username,
      });

      this.scheduleRespawn(key, roomId, playerId, server);
      return;
    }
  }

  private scheduleRespawn(
    key: string,
    roomId: string,
    playerId: string,
    server: Server,
  ): void {
    setTimeout(async () => {
      try {
        // Guard: skip if the player already reconnected or game ended
        const currentIsDead = await this.redisService.hGet(key, 'isDead');
        if (currentIsDead !== 'true') return;

        const newPos = await this.physicsService.getSpawnPosition(roomId);

        await this.redisService.hSet(key, {
          isDead: 'false',
          health: String(100),
          position: JSON.stringify(newPos),
          lastHitAt: String(Date.now()),
        });

        server.to(playerId).emit('spawnPoint', newPos);
        server.to(roomId).emit('playerRespawned', {
          id: playerId,
          position: newPos,
          health: MAX_HEALTH,
        });
      } catch (err) {
        console.error(`[Combat] Respawn failed for ${playerId}:`, err);
      }
    }, RESPAWN_DELAY_MS);
  }
}
