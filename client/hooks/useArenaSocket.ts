// hooks/useArenaSocket.ts
//
/**
 * Owns the entire in-match socket conversation (flow C2, server → client).
 * - registers every arena listener in one effect, tears them all down on unmount
 * - folds payloads into useRoomStore / usePlayerStore / the scene's refs
 * - components read those; none of them call socket.on any more
 *
 * Outbound emits live in lib/arenaEmit.ts.
 * Lobby traffic lives in useMatchmaking.ts — do not add to it.
 *
 * NOT here: the navigation guards in page.tsx (unmount debounced-disconnect,
 * beforeunload, popstate). Those are browser/navigation concerns, not socket
 * protocol.
 */

import { playSound, playTrapSound } from '@/lib/sound';
import { useManaStore } from '@/lib/mana';
import { useTrapsStore } from '@/lib/traps';
import { useStatusStore } from '@/lib/status';
import { setStunnedUntil } from '@/lib/input';
import type { TrapInfo } from '../../shared/traps';
import { usePotionsStore, type EffectName } from '@/lib/potions';
import type { PotionSpot, PotionType } from '../../shared/potions';
import { useLevelsStore } from '@/lib/levels';
import { useScorePopups } from '@/lib/scorePopups';
import type { KillBonus, ScoreReason } from '../../shared/scoring';
import type { StreakLevel } from '../../shared/levels';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { EventEmitter } from 'events';
import { Vector3, type PositionalAudio } from 'three';
import socket from '@/lib/socket';
import { emitPing } from '@/lib/arenaEmit';
import { usePlayerStore } from '@/hooks/usePlayerStore';
import { useRoomStore, type Player } from '@/hooks/useRoomStore';
import { useGameInfoStore } from '@/hooks/useGameInfoStore';
import { stopAllSounds } from '@/lib/sound';
import {
  onFireballExploded,
  onFireballSpawned,
  pushKnockback,
  resetFireballs,
  type FireballExplodedPayload,
  type FireballSpawnedPayload,
} from '@/lib/fireballs';

/** A remote opponent's latest known transform — written by 'playerMoved',
 *  read imperatively by RemoteOpponents/Opponent (landmine 2: never move
 *  this into a store, it's per-frame-hot). */
export interface RemotePlayerData {
  user: any;
  position: Vector3;
  velocity: Vector3;
  cameraDirection: Vector3;
}

/** The authoritative snapshot an Opponent dead-reckons from between packets. */
export interface RemotePlayerSnapshot {
  position: Vector3;
  velocity: Vector3;
  cameraDirection: Vector3;
  time: number;
}

/** Latest `hit` the server reported, plus a bump counter so a frame loop can
 *  tell one hit from the next. HitImpact drains this in its useFrame. */
export interface HitTrigger {
  seq: number;
  rayOrigin: { x: number; y: number; z: number };
}

export interface UseArenaSocketOptions {
  /** Fires when the local player dies (`youDied`). page.tsx uses it to reset
   *  the kill-feed streak — a concern that lives with the kill feed, not here. */
  onLocalDeath?: () => void;
  /** Owned by page.tsx, handed to RemoteOpponents too — 'playerMoved' writes
   *  remote transforms straight into it (landmine 2). */
  playerDataRef: RefObject<Record<string, RemotePlayerData>>;
  /** page.tsx's crosshair ref; 'youHit' ticks it directly, same one-hop
   *  pattern as hitTriggerRef. */
  crosshairRef?: RefObject<{ triggerHit: (damage?: number, killed?: boolean) => void } | null>;
  /** Fires when the local player gets credited with a kill ('playerDead'),
   *  so page.tsx can push it onto its kill-feed toast. */
  onKillCredited?: (victimName: string) => void;
}

export interface UseArenaSocket {
  hitTriggerRef: RefObject<HitTrigger>;
  /** Round-trip time in ms, refreshed once a second off `pong-check`. */
  pingRef: RefObject<number>;
  /** Interpolation factor derived from ping; RemoteOpponents reads it. */
  smoothnessRef: RefObject<number>;
  /** True from `youDied` until the local respawn timer clears it. */
  isPlayerDeadRef: RefObject<boolean>;
  /** Killer's socket id, captured from `playerDead` when we're the victim;
   *  feeds KillCam. Cleared on respawn. */
  killerIdRef: RefObject<string | null>;
  /** Latched by `gameOver`; the page's navigation guards key off it. */
  gameOver: boolean;

  // --- RemoteOpponents' render list + delivery channels (B5). RemoteOpponents
  // is a pure consumer of these now — no socket import, no local bookkeeping.
  /** Ids of currently-rendered remote opponents (server broadcasts are the
   *  source of truth; membership starts on their first 'playerMoved'). */
  remotePlayerIds: string[];
  remotePlayerUsernamesRef: RefObject<Record<string, string>>;
  remoteSnapshotRef: RefObject<Record<string, RemotePlayerSnapshot>>;
  /** One-shot event fan-out per opponent — EventEmitter, not a store, because
   *  Opponent needs "this exact shot/death/hit/ability happened," not "did a
   *  value change" (same reasoning as hitTriggerRef, different mechanism). */
  remoteDeathEvent: EventEmitter;
  remoteHitEvent: EventEmitter;
  remoteAbilityEvent: EventEmitter;
  /** Fired on every server-authoritative health change for any player
   *  ('playerHealthChanged' from a hit/regen tick, or 'playerRespawned'
   *  resetting to full) — drives each Opponent's floating health bar. */
  remoteHealthEvent: EventEmitter;
  setRemoteWalkAudioRef: (userId: string, audio: PositionalAudio) => void;
}

/** Traps, stun, mana and status belong to one match: clear them when it ends or the page unmounts. */
function resetTrapState() {
  useTrapsStore.getState().reset();
  useManaStore.getState().reset();
  useStatusStore.getState().reset();
  setStunnedUntil(0);
}

const PING_CHECK_INTERVAL = 1000;
const RESPAWN_TIMEOUT = 5000;

export function useArenaSocket(options: UseArenaSocketOptions): UseArenaSocket {
  const { onLocalDeath, playerDataRef, crosshairRef, onKillCredited } = options;

  // Trigger refs: server events the page's scene consumes imperatively, not as
  // state. The hook writes; a component's frame loop reads. See landmine 2.
  const hitTriggerRef = useRef<HitTrigger>({ seq: 0, rayOrigin: { x: 0, y: 0, z: 0 } });

  // Page-lifecycle refs (B2). Owned here, handed back to page.tsx, which is the
  // one component that both calls this hook and renders the scene — a single
  // prop hop, not drilling.
  const pingRef = useRef(0);
  const smoothnessRef = useRef(0);
  const isPlayerDeadRef = useRef(false);
  const killerIdRef = useRef<string | null>(null);

  const [gameOver, setGameOver] = useState(false);

  // Keep the callback current without re-running the socket effect.
  const onLocalDeathRef = useRef(onLocalDeath);
  onLocalDeathRef.current = onLocalDeath;
  const onKillCreditedRef = useRef(onKillCredited);
  onKillCreditedRef.current = onKillCredited;

  // RemoteOpponents' bookkeeping (B5) — lifted out of that component so it
  // can be a pure prop consumer. playerIds needs to be state (it drives
  // RemoteOpponents' render list); everything else is a ref RemoteOpponents
  // reads imperatively.
  const [remotePlayerIds, setRemotePlayerIds] = useState<string[]>([]);
  const remotePlayerIdsRef = useRef<string[]>([]);
  const remotePlayerUsernamesRef = useRef<Record<string, string>>({});
  const remoteSnapshotRef = useRef<Record<string, RemotePlayerSnapshot>>({});
  const deadPlayersRef = useRef<Set<string>>(new Set());
  const remoteDeathEvent = useRef(new EventEmitter()).current;
  const remoteHitEvent = useRef(new EventEmitter()).current;
  const remoteAbilityEvent = useRef(new EventEmitter()).current;
  const remoteHealthEvent = useRef(new EventEmitter()).current;
  const walkAudioRefs = useRef<Record<string, PositionalAudio>>({});

  const addRemotePlayer = useCallback((id: string, username?: string) => {
    if (!remotePlayerIdsRef.current.includes(id)) {
      remotePlayerIdsRef.current.push(id);
      if (username) remotePlayerUsernamesRef.current[id] = username;
      setRemotePlayerIds([...remotePlayerIdsRef.current]);
    } else if (username) {
      remotePlayerUsernamesRef.current[id] = username;
    }
  }, []);

  const removeRemotePlayer = useCallback((id: string) => {
    if (!remotePlayerIdsRef.current.includes(id)) return;
    remotePlayerIdsRef.current = remotePlayerIdsRef.current.filter((pid) => pid !== id);
    delete remotePlayerUsernamesRef.current[id];

    const walkAudio = walkAudioRefs.current[id];
    if (walkAudio) {
      try { if (walkAudio.isPlaying) walkAudio.stop(); } catch { /* already stopped */ }
      delete walkAudioRefs.current[id];
    }

    delete playerDataRef.current[id];
    delete remoteSnapshotRef.current[id];
    deadPlayersRef.current.delete(id);

    setRemotePlayerIds([...remotePlayerIdsRef.current]);
  }, [playerDataRef]);

  const setRemoteWalkAudioRef = useCallback((userId: string, audio: PositionalAudio) => {
    walkAudioRefs.current[userId] = audio;
  }, []);

  useEffect(() => {
    // --- connect: keep the local player's socket id in the store, current
    // across reconnects (socket.id is reassigned on every connect). Consumers
    // read it from the store instead of having it prop-drilled through the scene.
    const syncSocketId = () => usePlayerStore.getState().setSocketId(socket.id ?? '');
    syncSocketId();

    // --- pong-check: RTT + a ping-derived smoothing factor. Registered once;
    // the interval below only emits.
    const handlePong = (clientTime: number) => {
      const pingValue = Date.now() - clientTime;
      pingRef.current = pingValue;
      const maxPing = 500;
      const minFactor = 0.5;
      const maxFactor = 10;
      const clampedPing = Math.min(Math.max(pingValue, 0), maxPing);
      smoothnessRef.current = maxFactor - (clampedPing / maxPing) * (maxFactor - minFactor);
    };
    const pingInterval = setInterval(() => emitPing(Date.now(), pingRef.current), PING_CHECK_INTERVAL);

    // --- youDied: local death flag + respawn timer.
    const handleYouDied = () => {
      isPlayerDeadRef.current = true;
      onLocalDeathRef.current?.();
      setTimeout(() => {
        isPlayerDeadRef.current = false;
        killerIdRef.current = null;
      }, RESPAWN_TIMEOUT);
    };

    // --- playerDead: broadcast to the whole room. One listener, all four
    // effects from landmine 1 now live here: killcam capture (B2),
    // Scoreboard's kills/deaths + kill feed (B3), GameInfo's killer name
    // (B4), and RemoteOpponents' death animation + delayed removal (B5).
    const handlePlayerDead = ({
      killerSocketId,
      victimSocketId,
      killerName,
      victimName,
      killerScore,
      bonuses = [],
      assisters = [],
    }: {
      killerSocketId: string;
      victimSocketId: string;
      killerName: string;
      victimName: string;
      killerScore?: number;
      bonuses?: KillBonus[];
      assisters?: { id: string; name: string; score: number; assists: number }[];
    }) => {
      // effect 1 of 4 — killcam capture, only when we're the victim
      // effect 3 of 4 — GameInfo's "Eliminated by <name>" toast, same guard
      if (victimSocketId === socket.id) {
        killerIdRef.current = killerSocketId;
        useGameInfoStore.getState().setKillerName(killerName);
      }

      // effect 2 of 4 — Scoreboard: kills/deaths tally + kill feed entry
      const room = useRoomStore.getState();
      room.updatePlayer(killerSocketId, {
        kills: (room.getPlayer(killerSocketId)?.kills || 0) + 1,
        ...(killerScore !== undefined && { score: killerScore }),
      });
      for (const a of assisters) room.updatePlayer(a.id, { score: a.score, assists: a.assists });
      room.updatePlayer(victimSocketId, { deaths: (room.getPlayer(victimSocketId)?.deaths || 0) + 1 });
      room.addKillFeedItem({
        id: `${killerName}-${victimName}-${Date.now()}`,
        killerId: killerSocketId,
        victimId: victimSocketId,
        killerName,
        victimName,
        timestamp: Date.now(),
        bonuses,
        assisterNames: assisters.map((a) => a.name),
      });

      // effect 4 of 4 — RemoteOpponents: kill toast (only when we're the
      // killer), death animation, then delayed removal. The delay must stay
      // above DeathExplosion's LIFETIME or debris pops out early.
      if (killerSocketId === socket.id) {
        onKillCreditedRef.current?.(victimName);
      }
      useTrapsStore.getState().clearAlert(victimSocketId);
      if (victimSocketId === socket.id) {
        // death ends a stun on the server too
        useTrapsStore.getState().setStunned(0);
        setStunnedUntil(0);
      }
      remoteDeathEvent.emit('playDeathAnimation', { id: victimSocketId });
      deadPlayersRef.current.add(victimSocketId);
      setTimeout(() => {
        removeRemotePlayer(victimSocketId);
      }, 2500);
    };

    // --- scored: private to whoever earned points; drives the "+100 KILL" popups.
    const handleScored = ({ reasons }: { reasons: ScoreReason[]; points: number }) => {
      useScorePopups.getState().push(reasons);
    };

    // --- playerJoined: append the new player to the room store; Scoreboard
    // reads from there.
    const handlePlayerJoined = (player: Player) => {
      useRoomStore.getState().addPlayers([player]);
    };

    // --- gameOver: stop sounds and leave the room, which the server is wiping.
    // The page shows the final scores until the player exits, and its nav guards
    // stand down once `gameOver` is set.
    const handleGameOver = () => {
      setGameOver(true);
      resetTrapState();
      stopAllSounds();
      resetFireballs();
      socket.disconnect();
      document.exitPointerLock(); // the exit button needs the mouse
    };

    // hit — one event, two effects: HitImpact's particle burst (via the trigger
    // ref, B1) and GameInfo's health + screen-flash (via the store, B4). Trust
    // the server's post-hit health instead of guessing locally — a
    // locally-decremented value never resyncs with Redis truth if a 'hit'
    // event is ever dropped or reordered.
    const handleShotAnimation = ({ rayOrigin, health }: { rayOrigin: { x: number; y: number; z: number }; health: number }) => {
      if (!rayOrigin) return;
      const t = hitTriggerRef.current;
      t.seq += 1;
      t.rayOrigin = rayOrigin;

      useGameInfoStore.getState().setHealth(health);
      useGameInfoStore.getState().triggerHit(rayOrigin);
    };

    // updateForest — server nudges the drifting forest mesh; Ground lerps to it.
    const handleUpdateForest = ({ position }: { id?: string; position: { x: number; y: number; z: number } }) => {
      useRoomStore.getState().setForestTarget([position.x, position.y, position.z]);
    };

    // healthRegen / playerRespawned — local-player-only
    // HUD state (GameInfo). Filtered against our own socket id since the
    // server broadcasts these room-wide.
    const handleHealthRegen = ({ id, health }: { id: string; health: number }) => {
      if (id === socket.id) {
        useGameInfoStore.getState().setHealth(health);
      }
    };

    const handlePlayerRespawned = ({ id, health }: { id: string; health?: number }) => {
      if (id === socket.id) {
        useGameInfoStore.getState().setHealth(100);
        useGameInfoStore.getState().setKillerName(null);
      }
      // Roomwide too — resets that player's health-bar overlay for everyone
      // else (B5), same fan-out shape as handleShieldChanged below.
      remoteHealthEvent.emit('healthChanged', { id, health: health ?? 100 });
    };

    // playerHealthChanged — roomwide health sync from a hit or a regen tick
    // (see CombatService.handleShoot/tickRegen on the server). Everyone's
    // health-bar overlay for that player stays in sync; the local player's
    // own HUD health instead comes from the targeted 'hit'/'healthRegen'
    // above, which is why this one has no local-id branch.
    const handlePlayerHealthChanged = (payload: { id: string; health: number }) => {
      remoteHealthEvent.emit('healthChanged', payload);
    };

    // shieldChanged — someone raised or lowered their shield. The local
    // player's own state is already set optimistically by TPP, so this only
    // fans out to whichever Opponent the id belongs to.
    const handleShieldChanged = ({ id, up }: { id: string; up: boolean }) => {
      if (id === socket.id) return;
      remoteAbilityEvent.emit('shieldChanged', { id, up });
    };

    // hitBlocked — a blast landed on our raised shield; flash the arc.
    const handleHitBlocked = () => {
      useGameInfoStore.getState().bumpBlockSeq();
    };

    // receiveMessage — chat log; GameInfo renders the store's array directly.
    const handleReceiveMessage = ({ userId, message }: { userId: string; message: string }) => {
      useGameInfoStore.getState().addChatMessage({
        id: `${userId}-${Date.now()}`,
        playerName: userId,
        message,
        timestamp: new Date(),
      });
    };

    // youHit — server-authoritative hit marker for a fireball blast we fired:
    // one per player damaged, with the damage done and whether it killed them
    // (a kill gets the bigger red marker). crosshairRef is page.tsx's.
    const handleYouHit = (payload?: { damage?: number; killed?: boolean }) => {
      crosshairRef?.current?.triggerHit(payload?.damage, payload?.killed === true);
    };

    // fireballSpawned / fireballExploded — a fireball launched (by anyone,
    // including us: matched to our predicted one by clientId) or detonated.
    // lib/fireballs.ts owns the flight; FireballRenderer draws it.
    const handleFireballSpawned = (payload: FireballSpawnedPayload) => {
      onFireballSpawned(payload, socket.id ?? '', pingRef.current / 2);
    };
    const handleFireballExploded = (payload: FireballExplodedPayload) => {
      onFireballExploded(payload);
    };

    // playerLevel — someone's streak level changed (1-3). Drives fireball
    // colours and rune rings; level-ups get a short announcement.
    const handlePlayerLevel = ({ id, level, username }: { id: string; level: StreakLevel; username: string }) => {
      const levels = useLevelsStore.getState();
      const before = levels.levels[id] ?? 1;
      levels.setLevel(id, level);
      if (level <= before) return;
      const me = id === socket.id;
      if (level === 3) {
        levels.announce({ text: me ? 'You are UNSTOPPABLE' : `${username} is UNSTOPPABLE`, level, at: Date.now() });
      } else if (me) {
        levels.announce({ text: 'Level 2: fireballs empowered', level, at: Date.now() });
      }
    };

    // Potions: flask spots (snapshot on join, full state when the room starts),
    // pickups, refills, and timed effects on anyone (haste, volatile).
    const handlePotionsState = ({ spots }: { spots: PotionSpot[] }) => usePotionsStore.getState().setSpots(spots);
    const handlePotionsSnapshot = ({ spots, effects }: { spots: PotionSpot[]; effects: { id: string; effect: EffectName; durationMs: number }[] }) => {
      const store = usePotionsStore.getState();
      if (spots.length) store.setSpots(spots);
      for (const e of effects) store.setEffect(e.id, e.effect, e.durationMs);
    };
    const handlePotionTaken = ({ spotId, playerId, type }: { spotId: number; playerId: string; type: PotionType }) => {
      usePotionsStore.getState().setAvailable(spotId, false);
      if (playerId === socket.id) playSound('cast', { volume: 0.5, rate: type === 'heal' ? 1.6 : 1.3 });
    };
    const handlePotionRespawned = ({ spotId }: { spotId: number }) => usePotionsStore.getState().setAvailable(spotId, true);
    const handlePlayerEffect = ({ id, effect, durationMs }: { id: string; effect: EffectName; durationMs: number }) =>
      usePotionsStore.getState().setEffect(id, effect, durationMs);

    // Traps: only the owner hears about their traps (placed / gone / rejected /
    // sprung); the victim only learns they're stunned.
    const handleTrapPlaced = ({ trap }: { trap: TrapInfo }) => useTrapsStore.getState().addTrap(trap);
    const handleTrapRemoved = ({ id }: { id: string }) => useTrapsStore.getState().removeTrap(id);
    // enemyTrap / enemyTrapRemoved — someone else's trap: just its centre, for a faint glow.
    const handleEnemyTrap = (t: { id: string; x: number; y: number; z: number }) => useTrapsStore.getState().addEnemyTrap(t);
    const handleEnemyTrapRemoved = ({ id }: { id: string }) => useTrapsStore.getState().removeEnemyTrap(id);
    const handleTrapSprung = ({ victimId, victimName, durationMs }: { trapId: string; victimId: string; victimName: string; durationMs: number }) => {
      useTrapsStore.getState().addAlert(victimId, victimName, durationMs);
      playTrapSound('owner');
    };
    const handleYouStunned = ({ durationMs }: { durationMs: number }) => {
      useTrapsStore.getState().setStunned(durationMs);
      setStunnedUntil(Date.now() + durationMs);
      playTrapSound('victim');
    };
    // manaChanged — our own mana, after a spend and while it regenerates
    // (the server tells nobody else).
    const handleManaChanged = ({ mana }: { mana: number }) => useManaStore.getState().set(mana);
    // playerRegen / kingChanged — roomwide status: who is healing, who is king.
    const handlePlayerRegen = ({ id, on }: { id: string; on: boolean }) => useStatusStore.getState().setHealing(id, on);
    const handleKingChanged = ({ id }: { id: string | null }) => useStatusStore.getState().setKing(id ?? null);

    // knockback — a blast pushed us; TPP adds the impulse to its velocity.
    const handleKnockback = ({ impulse }: { impulse: { x: number; y: number; z: number } }) => {
      if (impulse) pushKnockback(impulse);
    };

    // playerMoved — high-frequency remote transforms. Written straight into
    // playerDataRef/remoteSnapshotRef (landmine 2: never a store for this).
    const handlePlayerMoved = (payload: {
      id: string;
      username?: string;
      position: { x: number; y: number; z: number };
      velocity: { x: number; y: number; z: number };
      cameraDirection: { x: number; y: number; z: number };
    }) => {
      const { id, username, position, velocity, cameraDirection } = payload;

      if (deadPlayersRef.current.has(id)) {
        // marked dead but moving again => respawned
        deadPlayersRef.current.delete(id);
      }

      playerDataRef.current[id] = {
        user: id,
        position: new Vector3(position.x, position.y, position.z),
        velocity: new Vector3(velocity.x, velocity.y, velocity.z),
        cameraDirection: new Vector3(cameraDirection.x, cameraDirection.y, cameraDirection.z),
      };

      // latest authoritative snapshot; the opponent dead-reckons on its own
      // velocity between packets and softly corrects toward this
      remoteSnapshotRef.current[id] = {
        position: playerDataRef.current[id].position.clone(),
        velocity: playerDataRef.current[id].velocity.clone(),
        cameraDirection: playerDataRef.current[id].cameraDirection.clone(),
        time: performance.now(),
      };

      addRemotePlayer(id, username);
    };

    const handlePlayerDisconnected = (id: string) => {
      removeRemotePlayer(id);
      useTrapsStore.getState().clearAlert(id);
      useStatusStore.getState().setHealing(id, false);
      useRoomStore.getState().removePlayer(id);
    };

    const handlePlayerHitReaction = (payload: { targetId: string }) => {
      remoteHitEvent.emit('playerHitReaction', { id: payload.targetId });
    };

    const handlePlayerWalking = (payload: { userId: string }) => {
      const audio = walkAudioRefs.current[payload.userId];
      if (audio && !audio.isPlaying) {
        audio.setMaxDistance(25);
        audio.setLoop(true);
        audio.setVolume(1);
        audio.play();
      }
    };

    const handlePlayerStopped = (payload: { userId: string }) => {
      const audio = walkAudioRefs.current[payload.userId];
      if (audio && audio.isPlaying) {
        audio.stop();
      }
    };

    socket.on('connect', syncSocketId);
    socket.on('pong-check', handlePong);
    socket.on('youDied', handleYouDied);
    socket.on('playerDead', handlePlayerDead);
    socket.on('scored', handleScored);
    socket.on('playerJoined', handlePlayerJoined);
    socket.on('gameOver', handleGameOver);
    socket.on('hit', handleShotAnimation);
    socket.on('updateForest', handleUpdateForest);
    socket.on('healthRegen', handleHealthRegen);
    socket.on('playerRespawned', handlePlayerRespawned);
    socket.on('shieldChanged', handleShieldChanged);
    socket.on('hitBlocked', handleHitBlocked);
    socket.on('receiveMessage', handleReceiveMessage);
    socket.on('youHit', handleYouHit);
    socket.on('playerMoved', handlePlayerMoved);
    socket.on('playerDisconnected', handlePlayerDisconnected);
    socket.on('fireballSpawned', handleFireballSpawned);
    socket.on('fireballExploded', handleFireballExploded);
    socket.on('knockback', handleKnockback);
    socket.on('playerLevel', handlePlayerLevel);
    socket.on('potionsState', handlePotionsState);
    socket.on('potionsSnapshot', handlePotionsSnapshot);
    socket.on('potionTaken', handlePotionTaken);
    socket.on('potionRespawned', handlePotionRespawned);
    socket.on('playerEffect', handlePlayerEffect);
    socket.on('trapPlaced', handleTrapPlaced);
    socket.on('trapRemoved', handleTrapRemoved);
    socket.on('enemyTrap', handleEnemyTrap);
    socket.on('enemyTrapRemoved', handleEnemyTrapRemoved);
    socket.on('manaChanged', handleManaChanged);
    socket.on('trapSprung', handleTrapSprung);
    socket.on('youStunned', handleYouStunned);
    socket.on('playerRegen', handlePlayerRegen);
    socket.on('kingChanged', handleKingChanged);
    // Ask for the flasks now that we're listening (the room-start broadcast may have come before).
    socket.emit('requestPotions');
    socket.on('playerHitReaction', handlePlayerHitReaction);
    socket.on('playerWalking', handlePlayerWalking);
    socket.on('playerStopped', handlePlayerStopped);
    socket.on('playerHealthChanged', handlePlayerHealthChanged);

    return () => {
      clearInterval(pingInterval);
      socket.off('connect', syncSocketId);
      socket.off('pong-check', handlePong);
      socket.off('youDied', handleYouDied);
      socket.off('playerDead', handlePlayerDead);
      socket.off('scored', handleScored);
      socket.off('playerJoined', handlePlayerJoined);
      socket.off('gameOver', handleGameOver);
      socket.off('hit', handleShotAnimation);
      socket.off('updateForest', handleUpdateForest);
      socket.off('healthRegen', handleHealthRegen);
      socket.off('playerRespawned', handlePlayerRespawned);
      socket.off('shieldChanged', handleShieldChanged);
      socket.off('hitBlocked', handleHitBlocked);
      socket.off('receiveMessage', handleReceiveMessage);
      socket.off('youHit', handleYouHit);
      socket.off('playerMoved', handlePlayerMoved);
      socket.off('playerDisconnected', handlePlayerDisconnected);
      socket.off('fireballSpawned', handleFireballSpawned);
      socket.off('fireballExploded', handleFireballExploded);
      socket.off('playerLevel', handlePlayerLevel);
      socket.off('potionsState', handlePotionsState);
      socket.off('potionsSnapshot', handlePotionsSnapshot);
      socket.off('potionTaken', handlePotionTaken);
      socket.off('potionRespawned', handlePotionRespawned);
      socket.off('playerEffect', handlePlayerEffect);
      socket.off('trapPlaced', handleTrapPlaced);
      socket.off('trapRemoved', handleTrapRemoved);
      socket.off('enemyTrap', handleEnemyTrap);
      socket.off('enemyTrapRemoved', handleEnemyTrapRemoved);
      socket.off('manaChanged', handleManaChanged);
      socket.off('trapSprung', handleTrapSprung);
      socket.off('youStunned', handleYouStunned);
      socket.off('playerRegen', handlePlayerRegen);
      socket.off('kingChanged', handleKingChanged);
      resetTrapState();
      socket.off('knockback', handleKnockback);
      resetFireballs();
      socket.off('playerHitReaction', handlePlayerHitReaction);
      socket.off('playerWalking', handlePlayerWalking);
      socket.off('playerStopped', handlePlayerStopped);
      socket.off('playerHealthChanged', handlePlayerHealthChanged);
      usePlayerStore.getState().setSocketId('');
    };
  }, [playerDataRef, crosshairRef, addRemotePlayer, removeRemotePlayer, remoteDeathEvent, remoteHitEvent, remoteAbilityEvent, remoteHealthEvent]);

  return {
    hitTriggerRef,
    pingRef,
    smoothnessRef,
    isPlayerDeadRef,
    killerIdRef,
    gameOver,
    remotePlayerIds,
    remotePlayerUsernamesRef,
    remoteSnapshotRef,
    remoteDeathEvent,
    remoteHitEvent,
    remoteAbilityEvent,
    remoteHealthEvent,
    setRemoteWalkAudioRef,
  };
}

/**
 * Inbound inventory — every event the server sends the client during a match.
 * 31 events, all owned by this hook (the old `playerShot` is gone with the
 * gun; `fireballSpawned`, `fireballExploded` and `knockback` replace it).
 *
 * event               | payload (rough)                                  | current owner
 * --------------------|-------------------------------------------------|------------------------
 * connect             | —                                               | useArenaSocket → usePlayerStore.socketId
 * pong-check          | clientTime: number                              | useArenaSocket → pingRef / smoothnessRef
 * youDied             | —                                               | useArenaSocket → isPlayerDeadRef (+ respawn timer)
 * playerDead          | { killerSocketId, victimSocketId, killerName,   | useArenaSocket — killcam, Scoreboard
 *                     |   victimName }                                  |   tally/feed, GameInfo killer name,
 *                     |                                                 |   RemoteOpponents death anim + removal
 * gameOver            | —                                               | useArenaSocket → gameOver (+ disconnect)
 * hit                 | { health, rayOrigin, ... }                      | useArenaSocket → gameInfoStore.health
 *                     |                                                 |   + hitTriggerRef (particles)
 * receiveMessage      | chat message                                    | useArenaSocket → gameInfoStore.chatMessages
 * playerRespawned     | { id, position, health }                        | useArenaSocket → gameInfoStore (local half)
 *                     |                                                 |   + remoteHealthEvent (remote half, B5)
 * playerHealthChanged | { id, health }                                  | useArenaSocket → remoteHealthEvent (B5) —
 *                     |                                                 |   roomwide, from a hit or regen tick; drives
 *                     |                                                 |   every Opponent's floating health bar
 * healthRegen         | { health }                                      | useArenaSocket → gameInfoStore.health
 * shieldChanged       | { id, up }                                      | useArenaSocket → remoteAbilityEvent (remote players only)
 * playerJoined        | player                                          | useArenaSocket → useRoomStore.players
 * playerMoved         | { id, position, velocity, cameraDirection }     | useArenaSocket → playerDataRef / remoteSnapshotRef
 * playerDisconnected  | { id }                                         | useArenaSocket → removeRemotePlayer
 * fireballSpawned     | { id, clientId, casterId, origin, velocity,     | useArenaSocket → lib/fireballs (pooled fireballs,
 *                     |   age, t }  (age = seconds already flown)       |   drawn by FireballRenderer); our own cast is
 *                     |                                                 |   matched to its predicted copy by clientId
 * fireballExploded    | { id, point, hits: [{id, damage}], fizzled? }   | useArenaSocket → lib/fireballs explosion queue
 *                     |                                                 |   (flash, sparks, scorch, shake, sound)
 * knockback           | { impulse: {x, y, z} }                          | useArenaSocket → lib/fireballs → TPP velocity
 * hitBlocked          | { rayOrigin }                                   | useArenaSocket → gameInfoStore.blockSeq (shield flash)
 * playerHitReaction   | { id, ... }                                     | useArenaSocket → remoteHitEvent
 * playerWalking       | { id }                                          | useArenaSocket → walkAudioRefs
 * playerStopped       | { id }                                          | useArenaSocket → walkAudioRefs
 * updateForest        | { id, position }                               | useArenaSocket → useRoomStore.forestTarget
 * youHit              | { targetId, damage, killed }                    | useArenaSocket → crosshairRef.triggerHit(damage, killed)
 * trapPlaced / trapRemoved | owner only                              | useArenaSocket → lib/traps (own traps, arming)
 * manaChanged         | { mana }  (own mana only)                       | useArenaSocket → lib/mana (HUD bar, cast/trap gating)
 * trapSprung          | { trapId, victimId, victimName, durationMs }    | useArenaSocket → lib/traps alerts (+ owner sound)
 * youStunned          | { durationMs }                                  | useArenaSocket → lib/traps + lib/input (frozen)
 * playerRegen         | { id, on }                                      | useArenaSocket → lib/status.healing
 * kingChanged         | { id: string | null, username? }               | useArenaSocket → lib/status.kingId
 */