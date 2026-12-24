import { Vector3 } from 'three';
import { Logger } from '@nestjs/common';

jest.mock('../players/players.service', () => ({ PlayersService: class PlayersService {} }));
jest.mock('../redis/redis.service', () => ({ RedisService: class RedisService {} }));

import { StompService } from './stomp.service';
import { FireballService } from './fireball.service';
import { CombatService } from './combat.service';
import { ManaService } from './mana.service';
import { PhysicsService } from '../physics/physics.service';
import { type Player, PLAYER_HEIGHT } from '../players/players.types';
import { FIREBALL_MANA_COST, MANA_MAX } from '../../../../shared/mana';
import {
  STOMP_COOLDOWN_MS,
  STOMP_DAMAGE_EDGE,
  STOMP_LEVEL_RADIUS,
  STOMP_MANA_COST,
  STOMP_RADIUS,
  stompDamage,
} from '../../../../shared/stomp';
import { DISTANCE_PER_POWER, MAX_DISTANCE_POWER } from '../../../../shared/distancePower';

Logger.overrideLogger(false);

const room = 'room1';
const T0 = 1_000_000;

/** A player standing on flat ground at (x, z). */
function player(id: string, x: number, z: number, extra: Partial<Player> = {}): Player {
  return {
    socketId: id, room, username: id,
    position: new Vector3(x, PLAYER_HEIGHT, z),
    velocity: new Vector3(),
    health: 100, isDead: false, kills: 0, deaths: 0,
    cameraDirection: new Vector3(0, 0, -1),
    lastHitAt: 0, shieldUp: false,
    ...extra,
  };
}

function harness(list: Player[], height: (x: number, z: number) => number = () => 0) {
  const players = Object.fromEntries(list.map((p) => [p.socketId, p]));
  const health = new Map<string, number>();
  const redis = {
    hIncrBy: async (key: string, _field: string, by: number) => {
      health.set(key, (health.get(key) ?? 100) + by);
      return health.get(key);
    },
    hSet: async () => undefined,
  } as any;
  const playersService = {
    getAllPlayersFromRoom: async () => players,
    getPlayerFromRoom: async (_room: string, id: string) => players[id] ?? null,
  } as any;
  const physics = new PhysicsService(playersService, { getHeight: height } as any);
  const mana = new ManaService();
  const combat = new CombatService(redis, playersService, physics, { onDeath: () => {}, takeDuePoison: () => [], isInvincible: () => false, poisonOnHit: () => {} } as any, mana);
  const emits: { to: string; event: string; payload: any }[] = [];
  const server = { to: (to: string) => ({ emit: (event: string, payload: any) => emits.push({ to, event, payload }) }) } as any;
  return {
    stomps: new StompService(playersService, physics, combat, mana),
    fireballs: new FireballService(playersService, physics, combat, mana),
    mana, server, emits, combat, physics,
    /** Damage dealt per player. */
    damage: () => Object.fromEntries(emits.filter((e) => e.event === 'youHit').map((e) => [e.payload.targetId, e.payload.damage])),
    count: (event: string) => emits.filter((e) => e.event === event).length,
  };
}

const me = { id: 'me', username: 'me' };
const stomper = (extra: Partial<Player> = {}) => player('me', 0, 0, extra);

describe('StompService', () => {
  it('hits everyone around, the closest hardest, and nobody past the radius', async () => {
    const h = harness([
      stomper(),
      player('near', 2, 0),
      player('behind', 0, 12),
      player('edge', -STOMP_RADIUS, 0),
      player('outside', 0, -(STOMP_RADIUS + 0.5)),
      player('dead', 1, 0, { isDead: true }),
    ]);
    expect(await h.stomps.stomp(room, me, h.server, T0)).toBe(true);
    expect(h.damage()).toEqual({
      near: Math.round(stompDamage(2 / STOMP_RADIUS, 1)),
      behind: Math.round(stompDamage(12 / STOMP_RADIUS, 1)),
      edge: STOMP_DAMAGE_EDGE[1],
    });
    expect(h.damage().near).toBeGreaterThan(h.damage().behind);
    // Everyone sees it at the stomper's feet; the stomper is neither hurt nor thrown.
    expect(h.emits.find((e) => e.event === 'stomped')).toEqual({
      to: room, event: 'stomped', payload: { id: 'me', point: { x: 0, y: 0, z: 0 }, radius: STOMP_RADIUS, power: 1 },
    });
    expect(h.emits.filter((e) => e.to === 'me' && (e.event === 'knockback' || e.event === 'hit'))).toEqual([]);
    expect(h.emits.some((e) => e.to === 'near' && e.event === 'knockback')).toBe(true);
  });

  it.each([[1, 77], [2, 100], [3, 150]] as const)('at level %i does %i at the centre', async (level, max) => {
    const h = harness([stomper(), player('on', 0, 0), player('edge', STOMP_RADIUS * STOMP_LEVEL_RADIUS[level], 0)]);
    jest.spyOn(h.combat, 'levelOf').mockReturnValue(level);
    // Fatal hits run the kill bookkeeping, which needs a real Redis.
    jest.spyOn(h.combat as any, 'tryKill').mockResolvedValue(true);
    await h.stomps.stomp(room, me, h.server, T0);
    expect(h.damage()).toEqual({ on: max, edge: STOMP_DAMAGE_EDGE[level] });
  });

  it('multiplies damage by how far the slam dropped, once per slam', async () => {
    const h = harness([stomper(), player('t', 12, 0)]);
    jest.spyOn(h.combat as any, 'tryKill').mockResolvedValue(true);
    const base = stompDamage(12 / STOMP_RADIUS, 1);
    /** Slams from `drop` above the ground (where the harness's stomper is) and returns the damage. */
    const slam = async (drop: number, at: number, landsAfter = 1000) => {
      h.physics.recordPosition('me', new Vector3(0, PLAYER_HEIGHT + drop, 0), at);
      h.stomps.startSlam('me', at);
      await h.stomps.stomp(room, me, h.server, at + landsAfter);
      return h.damage().t;
    };
    expect(await slam(0, T0)).toBe(Math.round(base));
    expect(await slam(DISTANCE_PER_POWER, T0 + 10_000)).toBe(Math.round(base * 2));
    expect(await slam(10_000, T0 + 20_000)).toBe(Math.round(base * MAX_DISTANCE_POWER));
    // Landing below nothing: a slam up a slope is never weaker than one from the ground.
    expect(await slam(-20, T0 + 30_000)).toBe(Math.round(base));
    // One called off long ago doesn't count, nor does a landing without a start.
    expect(await slam(60, T0 + 40_000, 6000)).toBe(Math.round(base));
    await h.stomps.stomp(room, me, h.server, T0 + 60_000);
    expect(h.damage().t).toBe(Math.round(base));
  });

  it('goes through a ridge between the stomper and the target', async () => {
    const h = harness([stomper(), player('hidden', 12, 0)], (x) => (x > 4 && x < 8 ? 14 : 0));
    await h.stomps.stomp(room, me, h.server, T0);
    expect(h.damage()).toHaveProperty('hidden');
  });

  it('is blocked by a shield facing it, not by one facing away', async () => {
    const h = harness([
      stomper(),
      player('facing', 0, 6, { shieldUp: true, cameraDirection: new Vector3(0, 0, -1) }),
      player('away', 0, 7, { shieldUp: true, cameraDirection: new Vector3(0, 0, 1) }),
    ]);
    await h.stomps.stomp(room, me, h.server, T0);
    expect(Object.keys(h.damage())).toEqual(['away']);
    expect(h.count('shieldHit')).toBe(1);
  });

  it('enforces the cooldown, even for two stomps sent at once', async () => {
    const h = harness([stomper()]);
    const both = await Promise.all([h.stomps.stomp(room, me, h.server, T0), h.stomps.stomp(room, me, h.server, T0)]);
    expect(both).toEqual([true, false]);
    expect(await h.stomps.stomp(room, me, h.server, T0 + STOMP_COOLDOWN_MS / 2)).toBe(false);
    expect(await h.stomps.stomp(room, me, h.server, T0 + STOMP_COOLDOWN_MS)).toBe(true);
  });

  it('costs mana and is refused without enough', async () => {
    const h = harness([stomper()]);
    await h.stomps.stomp(room, me, h.server, T0);
    expect(h.mana.manaOf('me', T0)).toBe(MANA_MAX - STOMP_MANA_COST);
    h.mana.spend(room, 'me', h.mana.manaOf('me', T0), h.server, {}, T0);
    expect(await h.stomps.stomp(room, me, h.server, T0 + STOMP_COOLDOWN_MS)).toBe(false);
    expect(h.count('stomped')).toBe(1);
  });

  it.each([
    ['the dead', { isDead: true }],
    ['a raised shield', { shieldUp: true }],
  ])('refuses %s', async (_who, extra) => {
    const h = harness([stomper(extra), player('near', 2, 0)]);
    expect(await h.stomps.stomp(room, me, h.server, T0)).toBe(false);
    expect(h.emits).toEqual([]);
  });

  it('shares its mana with fireballs but not its cooldown', async () => {
    const h = harness([stomper()]);
    const cast = { roomId: room, origin: { x: 0, y: 3, z: 0 }, direction: { x: 0, y: 0, z: -1 } };
    expect(await h.stomps.stomp(room, me, h.server, T0)).toBe(true);
    expect(await h.fireballs.castFireball(me, cast, h.server, T0)).not.toBeNull();
    expect(h.mana.manaOf('me', T0)).toBe(MANA_MAX - STOMP_MANA_COST - FIREBALL_MANA_COST);

    // Enough left for a fireball, not for a slam.
    h.mana.spend(room, 'me', h.mana.manaOf('me', T0) - FIREBALL_MANA_COST, h.server, {}, T0);
    const later = T0 + STOMP_COOLDOWN_MS;
    expect(await h.stomps.stomp(room, me, h.server, later)).toBe(false);
    expect(await h.fireballs.castFireball(me, cast, h.server, later)).not.toBeNull();
    h.fireballs.onModuleDestroy?.();
  });
});
