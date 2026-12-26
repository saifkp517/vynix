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
 * NOT here: getting into the arena and back into it (useMatchLost.ts), and the
 * navigation guards in page.tsx (leaving on unmount, popstate).
 */

import { countDeath, countKill } from '@/lib/analytics';
import { playBlock, playHit, playPickup } from '@/lib/combatSound';
import { startHitStop } from '@/lib/hitStop';
import { useManaStore, resetOrbLevels, setOrbLevel } from '@/lib/mana';
import type { OrbLevel } from '../../shared/mana';
import { useStatusStore } from '@/lib/status';
import { removeFromRadar, resetRadar, setRadar } from '@/lib/radar';
import { addPoisonNumber, resetPoisonNumbers } from '@/lib/poisonNumbers';
import { pullBox, usePotionsStore } from '@/lib/potions';
import { setKnownHealth } from '@/lib/playerHealth';
import type { EffectName, PotionBox, PotionType } from '../../shared/potions';
import type { TeamScores } from '../../shared/teams';
import { useLevelsStore } from '@/lib/levels';
import { killMethod, useScorePopups } from '@/lib/scorePopups';
import type { KillMethod } from '@/components/ui';
import { RESPAWN_DELAY_MS } from '../../shared/combat';
import type { KillBonus, ScoreReason } from '../../shared/scoring';
import type { StreakLevel } from '../../shared/levels';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { EventEmitter } from 'events';
import { Vector3, type PositionalAudio } from 'three';
import { arenaSocket } from '@/lib/arenaSocket';
import { emitPing, setArenaLive } from '@/lib/arenaEmit';
import { rememberRun } from '@/lib/run';
import { requestTeleport } from '@/lib/teleport';
import { usePlayerStore } from '@/hooks/usePlayerStore';
import { useRoomStore, type Player } from '@/hooks/useRoomStore';
import { useGameInfoStore, type LifeResult } from '@/hooks/useGameInfoStore';
import { queueStomp, type StompedPayload } from '@/lib/stomps';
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
  crosshairRef?: RefObject<{ triggerHit: (damage?: number, killed?: boolean) => void; triggerBlock: () => void } | null>;
  /** Fires when the local player gets credited with a kill ('playerDead'),
   *  so page.tsx can push it onto its kill-feed toast. */
  onKillCredited?: (victimName: string, method?: KillMethod) => void;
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

  // --- RemoteOpponents' render list + delivery channels (B5). RemoteOpponents
  // is a pure consumer of these now — no socket import, no local bookkeeping.
  /** Ids of currently-rendered remote opponents (server broadcasts are the
   *  source of truth; membership starts on their first 'playerMoved'). */
  remotePlayerIds: string[];
  remoteSnapshotRef: RefObject<Record<string, RemotePlayerSnapshot>>;
  /** One-shot event fan-out per opponent — EventEmitter, not a store, because
   *  Opponent needs "this exact shot/death/hit/ability happened," not "did a
   *  value change" (same reasoning as hitTriggerRef, different mechanism). */
  remoteDeathEvent: EventEmitter;
  remoteHitEvent: EventEmitter;
  remoteAbilityEvent: EventEmitter;
  /** Fired on every server-authoritative health change for any player
   *  ('playerHealthChanged' from a hit/regen tick, or 'playerRespawned'
   *  resetting to full) — drives how many orbs circle each Opponent. */
  remoteHealthEvent: EventEmitter;
  setRemoteWalkAudioRef: (userId: string, audio: PositionalAudio) => void;
}

/** How we stand as we enter the arena or return to it. */
interface VisitResumed {
  position: { x: number; y: number; z: number };
  cameraDirection: { x: number; y: number; z: number };
  health: number;
  mana: number;
  isDead: boolean;
  respawnMs: number;
  killerId?: string;
  killerName?: string;
  /** While dead: how the life went. */
  lastLife?: LifeResult;
}

/** Mana and status belong to one match: clear them when it ends or the page unmounts. */
function resetMatchState() {
  useManaStore.getState().reset();
  resetOrbLevels();
  resetRadar();
  resetPoisonNumbers();
  useStatusStore.getState().reset();
}

const PING_CHECK_INTERVAL = 1000;
// The server brings us back after RESPAWN_DELAY_MS ('playerRespawned'). Only if that never
// comes do we get up by ourselves, where we last spawned.
const RESPAWN_TIMEOUT = 8000;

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
  const remoteSnapshotRef = useRef<Record<string, RemotePlayerSnapshot>>({});
  const deadPlayersRef = useRef<Set<string>>(new Set());
  const remoteDeathEvent = useRef(new EventEmitter()).current;
  const remoteHitEvent = useRef(new EventEmitter()).current;
  const remoteAbilityEvent = useRef(new EventEmitter()).current;
  const remoteHealthEvent = useRef(new EventEmitter()).current;
  const walkAudioRefs = useRef<Record<string, PositionalAudio>>({});

  const addRemotePlayer = useCallback((id: string) => {
    if (!remotePlayerIdsRef.current.includes(id)) {
      remotePlayerIdsRef.current.push(id);
      setRemotePlayerIds([...remotePlayerIdsRef.current]);
    }
  }, []);

  const removeRemotePlayer = useCallback((id: string) => {
    if (!remotePlayerIdsRef.current.includes(id)) return;
    remotePlayerIdsRef.current = remotePlayerIdsRef.current.filter((pid) => pid !== id);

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
    // Read once, so on() and off() always reach the same socket (the tutorial
    // may take its stand-in out again before this effect cleans up).
    const socket = arenaSocket();

    // Who we are in this match: the server says so as it lets us in, before this
    // page opens (useMatchmaking). Not the socket's id, which changes on reconnecting.
    const me = () => usePlayerStore.getState().playerId;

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

    // --- youDied: local death flag, until the server respawns us.
    let respawnFallback: ReturnType<typeof setTimeout> | undefined;
    const comeBack = () => {
      clearTimeout(respawnFallback);
      isPlayerDeadRef.current = false;
      killerIdRef.current = null;
      useGameInfoStore.getState().setDead(false);
    };
    const handleYouDied = (life?: LifeResult) => {
      useGameInfoStore.getState().setLastLife(life?.score === undefined ? null : life); // the tutorial sends none
      if (life?.best !== undefined) useRoomStore.getState().updatePlayer(me(), { bestLife: life.best });
      isPlayerDeadRef.current = true;
      // The tutorial keeps its own time.
      useGameInfoStore.getState().setDead(true, life ? Date.now() + RESPAWN_DELAY_MS : null);
      onLocalDeathRef.current?.();
      clearTimeout(respawnFallback);
      respawnFallback = setTimeout(comeBack, RESPAWN_TIMEOUT);
    };

    // --- visitResumed: we are in the arena, just now or again after a lost
    // connection. First of a full snapshot, so all that was here before goes:
    // while we were away we heard nothing.
    const handleVisitResumed = (own: VisitResumed) => {
      for (const id of [...remotePlayerIdsRef.current]) removeRemotePlayer(id);
      deadPlayersRef.current.clear();
      resetFireballs();
      resetMatchState();
      useLevelsStore.getState().reset();

      useManaStore.getState().set(own.mana);
      useGameInfoStore.getState().setHealth(own.health);
      useGameInfoStore.getState().setKillerName(own.isDead ? (own.killerName ?? null) : null);
      useRoomStore.getState().setSpawnPoint(new Vector3(own.position.x, own.position.y, own.position.z));
      clearTimeout(respawnFallback);
      isPlayerDeadRef.current = own.isDead;
      useGameInfoStore.getState().setDead(own.isDead, own.isDead ? Date.now() + own.respawnMs : null);
      killerIdRef.current = own.isDead ? (own.killerId ?? null) : null;
      useGameInfoStore.getState().setLastLife(own.lastLife ?? null);
      if (own.isDead) {
        respawnFallback = setTimeout(comeBack, own.respawnMs + RESPAWN_TIMEOUT);
      } else {
        const { x, z } = own.cameraDirection;
        requestTeleport({ ...own.position, yaw: Math.atan2(-x, -z) });
      }
      // TPP takes the teleport before it next sends a position.
      setArenaLive(true);
    };
    const handleRoomAssigned = (payload: { roomId: string; playerId: string; resumeToken?: string; boot?: string; room?: unknown }) => {
      usePlayerStore.getState().setPlayerId(payload.playerId);
      rememberRun(payload);
    };
    const handleRoomSnapshot = ({ roomPlayers }: { roomPlayers: Record<string, Player> }) =>
      useRoomStore.getState().setPlayers(Object.values(roomPlayers));

    // --- playerDead: broadcast to the whole room. One listener, all four
    // effects from landmine 1 now live here: killcam capture (B2),
    // Scoreboard's kills/deaths + kill feed (B3), GameInfo's killer name
    // (B4), and RemoteOpponents' death animation + delayed removal (B5).
    const handlePlayerDead = ({
      killerId,
      victimId,
      killerName,
      victimName,
      killerScore,
      bonuses = [],
      assisters = [],
    }: {
      killerId: string;
      victimId: string;
      killerName: string;
      victimName: string;
      killerScore?: number;
      bonuses?: KillBonus[];
      assisters?: { id: string; name: string; score: number; assists: number }[];
    }) => {
      // effect 1 of 4 — killcam capture, only when we're the victim
      // effect 3 of 4 — GameInfo's "Eliminated by <name>" toast, same guard
      if (victimId === me()) {
        killerIdRef.current = killerId;
        useGameInfoStore.getState().setKillerName(killerName);
        countDeath();
      }

      // effect 2 of 4 — Scoreboard: kills/deaths tally + kill feed entry
      const room = useRoomStore.getState();
      room.updatePlayer(killerId, {
        kills: (room.getPlayer(killerId)?.kills || 0) + 1,
        ...(killerScore !== undefined && { score: killerScore }),
      });
      for (const a of assisters) room.updatePlayer(a.id, { score: a.score, assists: a.assists });
      // The score was that life's.
      const victim = room.getPlayer(victimId);
      room.updatePlayer(victimId, {
        isDead: true, deaths: (victim?.deaths || 0) + 1, score: 0, bestLife: Math.max(victim?.bestLife ?? 0, victim?.score ?? 0),
      });
      room.addKillFeedItem({
        id: `${killerName}-${victimName}-${Date.now()}`,
        killerId,
        victimId,
        killerName,
        victimName,
        timestamp: Date.now(),
        bonuses,
        assisterNames: assisters.map((a) => a.name),
      });

      // effect 4 of 4 — RemoteOpponents: kill toast (only when we're the
      // killer), death animation, then delayed removal. The delay must stay
      // above DeathExplosion's LIFETIME or debris pops out early.
      if (killerId === me()) {
        if (victimId !== killerId) countKill();
        onKillCreditedRef.current?.(victimName, killMethod(bonuses));
      }
      remoteDeathEvent.emit('playDeathAnimation', { id: victimId });
      deadPlayersRef.current.add(victimId);
      setTimeout(() => {
        removeRemotePlayer(victimId);
      }, 2500);
    };

    // --- scored: private to whoever earned points; drives the "+100 KILL" popups.
    const handleScored = ({ reasons }: { reasons: ScoreReason[]; points: number }) => {
      useScorePopups.getState().push(reasons);
    };

    // --- playerJoined: append the new player to the room store; Scoreboard
    // reads from there.
    const handlePlayerJoined = (player: Player & { id: string }) => {
      // The server calls it `id`; the store looks players up by playerId (their name, score).
      useRoomStore.getState().addPlayers([{ ...player, playerId: player.id }]);
    };

    // roomNotice — a real player joined or left; RoomNotices shows it.
    const handleRoomNotice = ({ name, joined }: { name: string; joined: boolean }) => {
      useRoomStore.getState().addNotice(name, joined);
    };

    // teamScores — both teams' points, in a match played in teams.
    const handleTeamScores = (scores: TeamScores) => useRoomStore.getState().setTeamScores(scores);

    // hit — one event, two effects: HitImpact's particle burst (via the trigger
    // ref, B1) and GameInfo's health + screen-flash (via the store, B4). Trust
    // the server's post-hit health instead of guessing locally — a
    // locally-decremented value never resyncs with the server's if a 'hit'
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
      if (id === me()) {
        useGameInfoStore.getState().setHealth(health);
      }
    };

    const handlePlayerRespawned = ({ id, health, position }: { id: string; health?: number; position: { x: number; y: number; z: number } }) => {
      if (id === me()) {
        // TPP stands us there as soon as we are no longer dead.
        useRoomStore.getState().setSpawnPoint(new Vector3(position.x, position.y, position.z));
        comeBack();
        useGameInfoStore.getState().setHealth(100);
        useGameInfoStore.getState().setKillerName(null);
      }
      // Roomwide too — resets that player's circling orbs for everyone
      // else (B5), same fan-out shape as handleShieldChanged below.
      useRoomStore.getState().updatePlayer(id, { isDead: false });
      setKnownHealth(id, health ?? 100);
      remoteHealthEvent.emit('healthChanged', { id, health: health ?? 100 });
    };

    // playerHealthChanged — roomwide health sync from a hit or a regen tick
    // (see CombatService.handleShoot/tickRegen on the server). Everyone's
    // orbs circling that player stay in sync; the local player's
    // own HUD health instead comes from the targeted 'hit'/'healthRegen'
    // above, which is why this one has no local-id branch.
    const handlePlayerHealthChanged = (payload: { id: string; health: number }) => {
      setKnownHealth(payload.id, payload.health); // for opponents that mount later
      remoteHealthEvent.emit('healthChanged', payload);
    };

    // shieldChanged — someone raised or lowered their shield. The local
    // player's own state is already set optimistically by TPP, so this only
    // fans out to whichever Opponent the id belongs to.
    const handleShieldChanged = ({ id, up }: { id: string; up: boolean }) => {
      if (id === me()) return;
      remoteAbilityEvent.emit('shieldChanged', { id, up });
    };

    // hitBlocked — a blast landed on our raised shield; flash the arc and
    // dampen the blast.
    const handleHitBlocked = () => {
      useGameInfoStore.getState().bumpBlockSeq();
      playBlock();
    };

    // shieldHit — a blast stopped by someone's shield: flash that shield, and
    // if the blast was ours, show the "blocked" marker instead of a hit marker.
    const handleShieldHit = ({ id, by }: { id: string; by: string }) => {
      if (id !== me()) remoteAbilityEvent.emit('shieldHit', { id });
      if (by === me()) crosshairRef?.current?.triggerBlock();
    };

    // youHit — server-authoritative hit marker for a fireball blast we fired:
    // one per player damaged, with the damage done and whether it killed them
    // (a kill gets the bigger red marker). crosshairRef is page.tsx's.
    const handleYouHit = (payload?: { targetId?: string; damage?: number; killed?: boolean }) => {
      const killed = payload?.killed === true;
      crosshairRef?.current?.triggerHit(payload?.damage, killed);
      if (payload?.targetId === me()) return; // caught in our own blast
      playHit(payload?.damage ?? 0, killed);
      if (killed) startHitStop();
    };

    // fireballSpawned / fireballExploded — a fireball launched (by anyone,
    // including us: matched to our predicted one by clientId) or detonated.
    // lib/fireballs.ts owns the flight; FireballRenderer draws it.
    const handleFireballSpawned = (payload: FireballSpawnedPayload) => {
      onFireballSpawned(payload, me(), pingRef.current / 2);
      if (payload.casterId !== me()) remoteAbilityEvent.emit('cast', { id: payload.casterId });
    };
    const handleFireballExploded = (payload: FireballExplodedPayload) => {
      onFireballExploded(payload);
    };

    // stomped — someone slammed the ground. Our own was drawn when it landed.
    const handleStomped = (payload: StompedPayload) => {
      if (payload.id !== me()) queueStomp(payload);
    };

    // playerLevel — someone's streak level changed (1-3). Drives fireball
    // colours and rune rings; level-ups get a short announcement.
    const handlePlayerLevel = ({ id, level, username }: { id: string; level: StreakLevel; username: string }) => {
      const levels = useLevelsStore.getState();
      const before = levels.levels[id] ?? 1;
      levels.setLevel(id, level);
      if (level <= before) return;
      const mine = id === me();
      if (level === 3) {
        levels.announce({ text: mine ? 'You are unstoppable' : `${username} is unstoppable`, level, at: Date.now() });
      } else if (mine) {
        levels.announce({ text: 'Level 2: attacks empowered', level, at: Date.now() });
      }
    };

    // Potions: the boxes on the ground (all of them on join and at the room's
    // start, then as they appear, are taken or expire) and timed effects on anyone.
    const handlePotionsState = ({ spots }: { spots: PotionBox[] }) => usePotionsStore.setState({ boxes: spots });
    const handlePotionsSnapshot = ({ spots, effects }: { spots: PotionBox[]; effects: { id: string; effect: EffectName; durationMs: number }[] }) => {
      // The whole picture, empty lists included: nothing from before survives it.
      usePotionsStore.setState({ boxes: spots, effects: {} });
      for (const e of effects) usePotionsStore.getState().setEffect(e.id, e.effect, e.durationMs);
    };
    const handlePotionsAdded = ({ spots }: { spots: PotionBox[] }) => usePotionsStore.getState().addBoxes(spots);
    const handlePotionsRemoved = ({ spotIds }: { spotIds: string[] }) => usePotionsStore.getState().removeBoxes(spotIds);
    const handlePotionTaken = ({ spotId, playerId, type }: { spotId: string; playerId: string; type: PotionType }) => {
      pullBox(spotId, playerId);
      if (playerId === me()) playPickup(type);
    };
    const handlePlayerEffect = ({ id, effect, durationMs }: { id: string; effect: EffectName; durationMs: number }) =>
      usePotionsStore.getState().setEffect(id, effect, durationMs);

    const handleSpawnShield = ({ id, up }: { id: string; up: boolean }) => useStatusStore.getState().setShielded(id, up);

    // positionCorrection — the server refused our last moves: back to where it has us.
    const handlePositionCorrection = ({ position }: { position: { x: number; y: number; z: number } }) => {
      if (!isPlayerDeadRef.current) requestTeleport({ x: position.x, y: position.y, z: position.z });
    };

    // poisonTick — poison hurt someone: a number rises from them, wherever they are.
    // Our own shows in the health bar.
    const handlePoisonTick = ({ id, damage }: { id: string; damage: number }) => {
      if (id !== me()) addPoisonNumber(id, damage);
    };

    // manaChanged — our own mana, after a spend and while it regenerates
    // (the server tells nobody else).
    const handleManaChanged = ({ mana }: { mana: number }) => useManaStore.getState().set(mana);
    // orbLevel — how full another player's mana looks; drives their orb.
    const handleOrbLevel = ({ id, level }: { id: string; level: OrbLevel }) => setOrbLevel(id, level);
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
      const { id, position, velocity, cameraDirection } = payload;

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

      addRemotePlayer(id);
    };

    // playerOutOfRange — they went too far away for the server to send us their
    // moves. Opponent hides itself while it has no snapshot, but stays mounted so
    // its health and shield stay right; their next 'playerMoved' shows it again.
    const handlePlayerOutOfRange = ({ id }: { id: string }) => {
      delete playerDataRef.current[id];
      delete remoteSnapshotRef.current[id];
    };

    const handlePlayerDisconnected = (id: string) => {
      removeRemotePlayer(id);
      removeFromRadar(id);
      useStatusStore.getState().setHealing(id, false);
      useStatusStore.getState().setShielded(id, false);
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

    socket.on('pong-check', handlePong);
    socket.on('visitResumed', handleVisitResumed);
    socket.on('roomAssigned', handleRoomAssigned);
    socket.on('roomSnapshot', handleRoomSnapshot);
    socket.on('youDied', handleYouDied);
    socket.on('playerDead', handlePlayerDead);
    socket.on('scored', handleScored);
    socket.on('playerJoined', handlePlayerJoined);
    socket.on('roomNotice', handleRoomNotice);
    socket.on('teamScores', handleTeamScores);
    socket.on('hit', handleShotAnimation);
    socket.on('updateForest', handleUpdateForest);
    socket.on('healthRegen', handleHealthRegen);
    socket.on('playerRespawned', handlePlayerRespawned);
    socket.on('shieldChanged', handleShieldChanged);
    socket.on('hitBlocked', handleHitBlocked);
    socket.on('shieldHit', handleShieldHit);
    socket.on('youHit', handleYouHit);
    socket.on('playerMoved', handlePlayerMoved);
    socket.on('playerOutOfRange', handlePlayerOutOfRange);
    socket.on('radar', setRadar);
    socket.on('playerDisconnected', handlePlayerDisconnected);
    socket.on('fireballSpawned', handleFireballSpawned);
    socket.on('fireballExploded', handleFireballExploded);
    socket.on('stomped', handleStomped);
    socket.on('knockback', handleKnockback);
    socket.on('playerLevel', handlePlayerLevel);
    socket.on('potionsState', handlePotionsState);
    socket.on('potionsSnapshot', handlePotionsSnapshot);
    socket.on('potionTaken', handlePotionTaken);
    socket.on('potionsAdded', handlePotionsAdded);
    socket.on('potionsRemoved', handlePotionsRemoved);
    socket.on('playerEffect', handlePlayerEffect);
    socket.on('spawnShield', handleSpawnShield);
    socket.on('positionCorrection', handlePositionCorrection);
    socket.on('poisonTick', handlePoisonTick);
    socket.on('manaChanged', handleManaChanged);
    socket.on('orbLevel', handleOrbLevel);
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
      clearTimeout(respawnFallback);
      socket.off('pong-check', handlePong);
      socket.off('visitResumed', handleVisitResumed);
      socket.off('roomAssigned', handleRoomAssigned);
      socket.off('roomSnapshot', handleRoomSnapshot);
      socket.off('youDied', handleYouDied);
      socket.off('playerDead', handlePlayerDead);
      socket.off('scored', handleScored);
      socket.off('playerJoined', handlePlayerJoined);
      socket.off('roomNotice', handleRoomNotice);
      socket.off('teamScores', handleTeamScores);
      socket.off('hit', handleShotAnimation);
      socket.off('updateForest', handleUpdateForest);
      socket.off('healthRegen', handleHealthRegen);
      socket.off('playerRespawned', handlePlayerRespawned);
      socket.off('shieldChanged', handleShieldChanged);
      socket.off('hitBlocked', handleHitBlocked);
      socket.off('shieldHit', handleShieldHit);
      socket.off('youHit', handleYouHit);
      socket.off('playerMoved', handlePlayerMoved);
      socket.off('playerOutOfRange', handlePlayerOutOfRange);
      socket.off('radar', setRadar);
      socket.off('playerDisconnected', handlePlayerDisconnected);
      socket.off('fireballSpawned', handleFireballSpawned);
      socket.off('fireballExploded', handleFireballExploded);
      socket.off('stomped', handleStomped);
      socket.off('playerLevel', handlePlayerLevel);
      socket.off('potionsState', handlePotionsState);
      socket.off('potionsSnapshot', handlePotionsSnapshot);
      socket.off('potionTaken', handlePotionTaken);
      socket.off('potionsAdded', handlePotionsAdded);
      socket.off('potionsRemoved', handlePotionsRemoved);
      socket.off('playerEffect', handlePlayerEffect);
      socket.off('spawnShield', handleSpawnShield);
      socket.off('positionCorrection', handlePositionCorrection);
      socket.off('poisonTick', handlePoisonTick);
      socket.off('manaChanged', handleManaChanged);
      socket.off('orbLevel', handleOrbLevel);
      socket.off('playerRegen', handlePlayerRegen);
      socket.off('kingChanged', handleKingChanged);
      resetMatchState();
      socket.off('knockback', handleKnockback);
      resetFireballs();
      socket.off('playerHitReaction', handlePlayerHitReaction);
      socket.off('playerWalking', handlePlayerWalking);
      socket.off('playerStopped', handlePlayerStopped);
      socket.off('playerHealthChanged', handlePlayerHealthChanged);
    };
  }, [playerDataRef, crosshairRef, addRemotePlayer, removeRemotePlayer, remoteDeathEvent, remoteHitEvent, remoteAbilityEvent, remoteHealthEvent]);

  return {
    hitTriggerRef,
    pingRef,
    smoothnessRef,
    isPlayerDeadRef,
    killerIdRef,
    remotePlayerIds,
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
 * 39 events, all owned by this hook (the old `playerShot` is gone with the
 * gun; `fireballSpawned`, `fireballExploded` and `knockback` replace it).
 *
 * event               | payload (rough)                                  | current owner
 * --------------------|-------------------------------------------------|------------------------
 * pong-check          | clientTime: number                              | useArenaSocket → pingRef / smoothnessRef
 * visitResumed        | { position, cameraDirection, health, mana,       | useArenaSocket — on entering and on every return:
 *                     |   isDead, respawnMs, killerId, killerName }     |   clears all, then roomAssigned, roomSnapshot,
 *                     |                                                 |   gameStarted etc. follow as in the lobby
 * youDied             |{ score, best }                                   | useArenaSocket → isPlayerDeadRef (+ respawn timer)
 * playerDead          | { killerId, victimId, killerName,               | useArenaSocket — killcam, Scoreboard
 *                     |   victimName }                                  |   tally/feed, GameInfo killer name,
 *                     |                                                 |   RemoteOpponents death anim + removal
 * hit                 | { health, rayOrigin, ... }                      | useArenaSocket → gameInfoStore.health
 *                     |                                                 |   + hitTriggerRef (particles)
 * playerRespawned     | { id, position, health }                        | useArenaSocket → gameInfoStore (local half)
 *                     |                                                 |   + remoteHealthEvent (remote half, B5)
 * playerHealthChanged | { id, health }                                  | useArenaSocket → remoteHealthEvent (B5) —
 *                     |                                                 |   roomwide, from a hit or regen tick; drives
 *                     |                                                 |   every Opponent's circling orbs
 * healthRegen         | { health }                                      | useArenaSocket → gameInfoStore.health
 * shieldChanged       | { id, up }                                      | useArenaSocket → remoteAbilityEvent (remote players only)
 * playerJoined        | player                                          | useArenaSocket → useRoomStore.players
 * roomNotice          | { name, joined }                                | useArenaSocket → useRoomStore.notices (bots too)
 * playerMoved         | { id, position, velocity, cameraDirection }     | useArenaSocket → playerDataRef / remoteSnapshotRef
 * playerOutOfRange    | { id }                                          | useArenaSocket → clears their transform (Opponent hides)
 * radar               | [id, x, z][]  (everyone alive, once a second)   | lib/radar → RadarUI, TPP respawn
 * playerDisconnected  | { id }                                         | useArenaSocket → removeRemotePlayer
 * fireballSpawned     | { id, clientId, casterId, origin, velocity,     | useArenaSocket → lib/fireballs (pooled fireballs,
 *                     |   age, t }  (age = seconds already flown)       |   drawn by FireballRenderer); our own cast is
 *                     |                                                 |   matched to its predicted copy by clientId
 * fireballExploded    | { id, point, hits: [{id, damage}], reach, fizzled?, | useArenaSocket → lib/fireballs explosion queue
 *                     |   blocked? }  (blocked = drawn blue)            |   (flash, sparks, shake, sound)
 * stomped             | { id, point, radius, power }                    | useArenaSocket → lib/stomps → StompRenderer
 * knockback           | { impulse: {x, y, z} }                          | useArenaSocket → lib/fireballs → TPP velocity
 * hitBlocked          | { rayOrigin }                                   | useArenaSocket → gameInfoStore.blockSeq (shield flash) + playBlock
 * shieldHit           | { id, by }                                      | useArenaSocket → Opponent shield flash, blocked marker
 * playerHitReaction   | { id, ... }                                     | useArenaSocket → remoteHitEvent
 * playerWalking       | { id }                                          | useArenaSocket → walkAudioRefs
 * playerStopped       | { id }                                          | useArenaSocket → walkAudioRefs
 * updateForest        | { id, position }                               | useArenaSocket → useRoomStore.forestTarget
 * youHit              | { targetId, damage, killed }                    | useArenaSocket → crosshairRef.triggerHit(damage, killed)
 * potionsState/Added  | { spots }                                       | useArenaSocket → lib/potions (boxes on the map)
 * potionsSnapshot     | { spots, effects }                              | useArenaSocket → lib/potions (replaces both)
 * potionsRemoved      | { spotIds }                                     | useArenaSocket → lib/potions
 * potionTaken         | { spotId, playerId, type }                      | useArenaSocket → lib/potions, pickup sound
 * playerEffect        | { id, effect, durationMs }                      | useArenaSocket → lib/potions.effects
 * spawnShield         | { id, up }                                      | useArenaSocket → lib/status.shielded (the bubble)
 * positionCorrection  | { position }  (our move was refused)            | useArenaSocket → lib/teleport → TPP
 * poisonTick          | { id, damage }                                  | useArenaSocket → lib/poisonNumbers
 * teamScores          | { blue, orange }  (matches in teams)            | useArenaSocket → useRoomStore.teamScores
 * manaChanged         | { mana }  (own mana only)                       | useArenaSocket → lib/mana (HUD bar, cast gating)
 * orbLevel            | { id, level: 0-3 }                              | useArenaSocket → lib/mana (opponents' orbs)
 * playerRegen         | { id, on }                                      | useArenaSocket → lib/status.healing
 * kingChanged         | { id: string | null, username? }               | useArenaSocket → lib/status.kingId
 */