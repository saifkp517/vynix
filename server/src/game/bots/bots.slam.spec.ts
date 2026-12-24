import { Vector3 } from 'three';
import { Logger } from '@nestjs/common';

// Redis, the accounts database and uuid are faked; movement, physics, combat,
// mana, stomp, fireballs and the terrain are the real thing.
jest.mock('uuid', () => ({ v4: () => 'test-id' }));
jest.mock('../players/players.service', () => ({ PlayersService: class {} }));
jest.mock('../redis/redis.service', () => ({ RedisService: class {} }));
jest.mock('../rooms/rooms.service', () => ({ RoomsService: class {} }));
jest.mock('../../stats/replays.service', () => ({ ReplaysService: class {} }));

import { BotsService } from './bots.service';
import { BOT_HEIGHT_SLAM_DROP, BOT_TICK_MS } from './bots.constants';
import { planLeap, type World } from './bots.air';
import { pickAttack } from './bots.attack';
import { pickPerch } from './bots.perch';
import { MovementService } from '../movement/movement.service';
import { PhysicsService } from '../physics/physics.service';
import { CombatService } from '../combat/combat.service';
import { FireballService } from '../combat/fireball.service';
import { ManaService } from '../combat/mana.service';
import { StompService } from '../combat/stomp.service';
import { type Player, PLAYER_HEIGHT } from '../players/players.types';
import { terrainHeight } from '../../../../shared/terrain';

Logger.overrideLogger(false);

const room = 'room1';

// ── The choices, on their own ────────────────────────────────────────────────

/** Flat ground with a table land 26 up, its cliff along x = 0. */
const table: World = { height: (x) => (x < -2 ? 26 : x > 0 ? 0 : -x * 13) };
const open = () => true;
const standing = (x: number, z: number, world: World) => new Vector3(x, world.height(x, z) + PLAYER_HEIGHT, z);
const leap = (from: Vector3, target: Vector3, world: World, clear = open) =>
  planLeap({ from, aim: target, target, speed: 24, hangTicks: 1, world, clear });

describe('planning a leap', () => {
  it('off a cliff it lands near the target, on the ground, far harder than a jump on the flat', () => {
    const target = standing(14, 0, table);
    const high = leap(standing(-5, 0, table), target, table)!;
    expect(high.landing.distanceTo(target)).toBeLessThan(2);
    expect(high.landing.y).toBeCloseTo(PLAYER_HEIGHT, 5);
    expect(high.drop).toBeGreaterThan(28);
    const flat = leap(standing(30, 0, table), target, table)!;
    expect(flat.drop).toBeLessThan(10);
    expect(high.damage).toBeGreaterThan(flat.damage * 1.4);
  });

  it('is none when something is in the way or the target is out of reach', () => {
    const from = standing(-5, 0, table);
    expect(leap(from, standing(14, 0, table), table, () => false)).toBeNull();
    expect(leap(from, standing(90, 0, table), table)).toBeNull();
  });
});

describe('picking a perch', () => {
  const target = standing(14, 0, table);
  const pick = (route: (point: Vector3) => number | null, world = table) =>
    pickPerch({
      from: standing(20, 20, world),
      target,
      world,
      route,
      leapFrom: (point) => leap(point, target, world),
      random: () => 0.5,
    });

  it('is high ground it can walk to and drop from onto the target', () => {
    const perch = pick(() => 8)!;
    expect(perch.point.y).toBeCloseTo(26 + PLAYER_HEIGHT, 5);
    expect(perch.plan.drop).toBeGreaterThanOrEqual(BOT_HEIGHT_SLAM_DROP);
    expect(perch.plan.landing.distanceTo(target)).toBeLessThan(24);
  });

  it('is none it cannot get to, or on flat ground', () => {
    expect(pick(() => null)).toBeNull();
    expect(pick(() => 8, { height: () => 0 })).toBeNull();
  });
});

describe('picking an attack', () => {
  const base = { distance: 10, reacted: true, mana: 100, fireReady: true, planning: false, leap: { drop: 8, damage: 60 } };

  it('slams up close, or from farther when the drop is worth it', () => {
    expect(pickAttack(base)).toBe('slam');
    expect(pickAttack({ ...base, distance: 30 })).toBe('fireball');
    expect(pickAttack({ ...base, distance: 30, leap: { drop: 30, damage: 90 } })).toBe('slam');
  });

  it('keeps mana back for a slam it is setting up', () => {
    const climbing = { ...base, distance: 40, planning: true, leap: null };
    expect(pickAttack(climbing)).toBeNull();
    expect(pickAttack({ ...climbing, distance: 10 })).toBe('fireball'); // but it defends itself
    expect(pickAttack({ ...climbing, leap: { drop: 30, damage: 90 } })).toBe('slam');
    expect(pickAttack({ ...base, mana: 19, leap: null })).toBeNull();
    expect(pickAttack({ ...base, mana: 14, leap: null })).toBe('fireball'); // too little to slam anyway
    expect(pickAttack({ ...base, distance: 60, mana: 19, leap: null })).toBe('fireball');
  });

  it('does nothing before it has reacted or without mana', () => {
    expect(pickAttack({ ...base, reacted: false })).toBeNull();
    expect(pickAttack({ ...base, mana: 4 })).toBeNull();
  });
});

// ── In a room, on the real map ───────────────────────────────────────────────

/** `up` units from the middle of a cliff (negative: below it), the one the tutorial teaches. */
const atCliff = (up: number, side = 0) => ({ x: 421 - 0.55 * up - 0.835 * side, z: -242 + 0.835 * up - 0.55 * side });

function player(id: string, at: { x: number; z: number }, extra: Partial<Player> = {}): Player {
  return {
    socketId: id,
    room,
    username: id,
    position: new Vector3(at.x, terrainHeight(at.x, at.z) + PLAYER_HEIGHT, at.z),
    velocity: new Vector3(),
    health: 1000,
    isDead: false,
    kills: 0,
    deaths: 0,
    cameraDirection: new Vector3(0, 0, 1),
    lastHitAt: 0,
    shieldUp: false,
    ...extra,
  };
}

function arena(list: Player[]) {
  const store = new Map(list.map((p) => [p.socketId, p]));
  const copy = (p: Player) => ({ ...p, position: p.position.clone(), cameraDirection: p.cameraDirection.clone() });
  const players = {
    getAllPlayersFromRoom: async () => Object.fromEntries([...store].map(([id, p]) => [id, copy(p)])),
    getPlayerFromRoom: async (_r: string, id: string) => (store.has(id) ? copy(store.get(id)!) : null),
    updatePlayerInRoom: async (_r: string, id: string, patch: Partial<Player>) => void Object.assign(store.get(id)!, patch),
  };
  const redis = {
    hIncrBy: async (key: string, field: 'health', by: number) => (store.get(key.split(':')[2])![field] += by),
    hSet: async () => undefined,
  };
  const potions = {
    nearestSpot: () => null,
    speedMultiplier: () => 1,
    isInvincible: () => false,
    poisonOnHit: () => {},
  };
  const emits: { event: string; payload: any }[] = [];
  const server = { to: () => ({ emit: (event: string, payload: any) => emits.push({ event, payload }) }) } as never;
  const terrain = { getHeight: terrainHeight };
  const physics = new PhysicsService(players as never, terrain as never);
  const mana = new ManaService();
  const combat = new CombatService(redis as never, players as never, physics, potions as never, mana);
  const movement = new MovementService(players as never, physics, { moved: () => {} } as never);
  const stomps = new StompService(players as never, physics, combat, mana);
  const fireballs = new FireballService(players as never, physics, combat, mana);
  const bots = new BotsService(
    players as never, movement, physics, combat, fireballs, terrain as never,
    potions as never, {} as never, mana, stomps,
  ) as any;
  const casts = jest.spyOn(fireballs, 'castFireball');
  const track: Vector3[] = [];

  /** Makes `id` a bot that has been after `targetId` for a while (or is still to notice anyone). */
  const arm = (id: string, targetId: string | null, extra: Record<string, unknown> = {}) => {
    physics.recordPosition(id, store.get(id)!.position);
    bots.botStates.set(id, {
      fsmState: 'ROAMING', moveSpeed: 4, engagementRadius: 104, holdDistance: 12, reactionDelayMs: 0,
      fireCooldownMs: 700, aimErrorMaxRad: 0, roamOffset: new Vector3(), nextThinkAt: 0, lastFiredAt: 0,
      lastSlamAt: 0, slamCooldownMs: 2000, slam: null, roomId: room, heightKeenness: 0, slamAimError: 0,
      slamHangTicks: 1, slamMiss: { x: 0, z: 0 }, perch: null, nextPerchAt: 0, vy: 0, targetAcquiredAt: 0,
      velocity: new Vector3(), knockback: new Vector3(), fightingBack: false, calmHeading: 0, nextCalmTurnAt: 0,
      detourDir: null, detourUntil: 0, shieldUntil: 0, shieldMinUntil: 0, nextShieldAt: 0,
      ...extra,
    });
    if (targetId) bots.botTargets.set(id, targetId);
    return bots.botStates.get(id);
  };
  const tick = async (count = 1) => {
    for (let i = 0; i < count; i++) {
      await bots.tickRoom(room, server);
      track.push(store.get('bot')!.position.clone());
      await jest.advanceTimersByTimeAsync(BOT_TICK_MS);
    }
  };
  const stomped = () => emits.filter((e) => e.event === 'stomped').map((e) => e.payload);
  const offGround = (id: string) => {
    const p = store.get(id)!.position;
    return p.y - terrainHeight(p.x, p.z) - PLAYER_HEIGHT;
  };
  return { store, bots, mana, server, arm, tick, stomped, offGround, casts, track, fireballs };
}

describe('bot slams on the map', () => {
  beforeEach(() => jest.useFakeTimers({ now: 1_000_000 }));
  afterEach(() => jest.useRealTimers());

  const onTheCliff = () =>
    arena([player('bot', atCliff(3), { isBot: true }), player('me', atCliff(-10))]);

  it('leaps off a cliff at the target and the server measures the drop', async () => {
    const w = onTheCliff();
    const state = w.arm('bot', 'me');
    await w.tick();
    expect(state.slam).not.toBeNull();
    for (let i = 0; i < 12 && state.slam; i++) await w.tick();
    expect(w.casts).not.toHaveBeenCalled(); // none from takeoff to stomp

    const [slam] = w.stomped();
    expect(slam.power).toBeGreaterThan(1.8);
    const target = w.store.get('me')!;
    expect(Math.hypot(slam.point.x - target.position.x, slam.point.z - target.position.z)).toBeLessThan(5);
    expect(target.health).toBeLessThan(1000);
    expect(w.offGround('bot')).toBeCloseTo(0, 3);
    // Travelled there: no tick covered more than a player's fall or run would.
    for (let i = 1; i < w.track.length; i++) expect(w.track[i].distanceTo(w.track[i - 1])).toBeLessThan(19);
    w.fireballs.onModuleDestroy();
  });

  it('climbs the cliff by jumping, as a player does, and slams from the top', async () => {
    const w = arena([player('bot', atCliff(-30, -6), { isBot: true }), player('me', atCliff(-8))]);
    const state = w.arm('bot', 'me', { heightKeenness: 1, holdDistance: 40 });
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    await w.tick();
    expect(state.perch).not.toBeNull();
    expect(state.perch.point.y).toBeGreaterThan(w.store.get('me')!.position.y + 15);
    for (let i = 0; i < 40 && !w.stomped().length; i++) await w.tick();
    jest.restoreAllMocks();

    const [slam] = w.stomped();
    expect(slam.power).toBeGreaterThan(1.6);
    expect(w.offGround('bot')).toBeCloseTo(0, 3);
    for (const p of w.track) expect(p.y - PLAYER_HEIGHT).toBeGreaterThanOrEqual(terrainHeight(p.x, p.z) - 0.01);
    w.fireballs.onModuleDestroy();
  });

  it.each([
    ['takes too long', (w: ReturnType<typeof arena>, state: any) => (state.perch.expiresAt = Date.now())],
    ['is for a target that moved away', (w: ReturnType<typeof arena>) => w.store.get('me')!.position.add(new Vector3(60, 0, 0))],
    ['gets the bot hurt', (w: ReturnType<typeof arena>) => (w.store.get('bot')!.health -= 40)],
  ])('gives up on a climb that %s', async (_why, trouble) => {
    const w = arena([player('bot', atCliff(-30, -6), { isBot: true }), player('me', atCliff(-8))]);
    const state = w.arm('bot', 'me', { heightKeenness: 1, holdDistance: 40 });
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    await w.tick();
    jest.restoreAllMocks();
    expect(state.perch).not.toBeNull();
    state.nextPerchAt = Infinity; // or it would plan again at once
    trouble(w, state);
    await w.tick(10);
    expect(state.perch).toBeNull();
    expect(w.offGround('bot')).toBeCloseTo(0, 3);
    w.fireballs.onModuleDestroy();
  });

  it('falls off a ledge it walks over instead of snapping to the bottom', async () => {
    // A recharging slam, and a target below: the bot walks off the cliff.
    const w = arena([player('bot', atCliff(5), { isBot: true }), player('me', atCliff(-14))]);
    w.arm('bot', 'me', { lastSlamAt: Date.now(), slamCooldownMs: 60_000 });
    await w.tick(12);
    expect(w.offGround('bot')).toBeCloseTo(0, 3);
    expect(w.track.at(-1)!.y).toBeLessThan(w.track[0].y - 20);
    for (let i = 1; i < w.track.length; i++) expect(w.track[i - 1].y - w.track[i].y).toBeLessThan(19);
    w.fireballs.onModuleDestroy();
  });

  it('does not slam without the mana, or while the slam recharges', async () => {
    const w = onTheCliff();
    w.mana.spend(room, 'bot', 90, w.server);
    const state = w.arm('bot', 'me');
    await w.tick();
    expect(state.slam).toBeNull();

    w.mana.reset(room, 'bot', w.server);
    Object.assign(state, { lastSlamAt: Date.now(), slamCooldownMs: 60_000, holdDistance: 40 });
    await w.tick(4);
    expect(state.slam).toBeNull();
    expect(w.stomped()).toHaveLength(0);
    w.fireballs.onModuleDestroy();
  });

  it('never targets a teammate', async () => {
    const w = arena([
      player('bot', atCliff(3), { isBot: true, team: 'blue' }),
      player('me', atCliff(-10), { team: 'blue' }),
    ]);
    w.arm('bot', null, { heightKeenness: 1 });
    await w.tick(10);
    expect(w.bots.botTargets.has('bot')).toBe(false);
    expect(w.stomped()).toHaveLength(0);
    expect(w.casts).not.toHaveBeenCalled();
    w.fireballs.onModuleDestroy();
  });
});
