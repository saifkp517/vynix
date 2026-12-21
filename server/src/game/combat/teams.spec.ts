import { Vector3 } from 'three';
import { Logger } from '@nestjs/common';

jest.mock('../players/players.service', () => ({ PlayersService: class PlayersService {} }));
jest.mock('../redis/redis.service', () => ({ RedisService: class RedisService {} }));

import { CombatService } from './combat.service';
import { FireballService } from './fireball.service';
import { ManaService } from './mana.service';
import { PotionsService } from './potions.service';
import { StompService } from './stomp.service';
import { PhysicsService } from '../physics/physics.service';
import { type Player } from '../players/players.types';
import { leadingTeam, teamForNewcomer, type Team } from '../../../../shared/teams';
import { POINTS } from '../../../../shared/scoring';

Logger.overrideLogger(false);

const room = 'room1';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

function harness() {
  const store: Record<string, Player> = {};
  const byKey = (k: string) => store[k.split(':')[2]] as any;
  const write = (k: string, fields: Record<string, string>) => {
    const p = byKey(k);
    if (!p) return;
    for (const [field, value] of Object.entries(fields)) {
      if (field === 'health' || field === 'lastHitAt') p[field] = Number(value);
      else if (field === 'isDead' || field === 'shieldUp') p[field] = value === 'true';
      else if (field === 'position') p[field] = new Vector3().copy(JSON.parse(value));
    }
  };
  const add = (k: string, field: string, by: number) => {
    const p = byKey(k);
    return p ? (p[field] = (p[field] ?? 0) + by) : by;
  };
  const redis = {
    watch: async () => {},
    unwatch: async () => {},
    hGet: async (k: string, field: string) => String(byKey(k)?.[field]),
    hSet: async (k: string, fields: Record<string, string>) => write(k, fields),
    hIncrBy: async (k: string, field: string, by: number) => add(k, field, by),
    healIfAlive: async () => -1,
    multi: () => {
      const ops: (() => void)[] = [];
      return {
        hincrby: (k: string, f: string, by: number) => ops.push(() => add(k, f, by)),
        hset: (k: string, f: string, v: string) => ops.push(() => write(k, { [f]: v })),
        exec: async () => ops.map((op) => op()),
      };
    },
  } as any;
  const players = {
    getAllPlayersFromRoom: async () =>
      Object.fromEntries(Object.entries(store).map(([id, p]) => [id, { ...p, position: p.position.clone() }])),
    getPlayerFromRoom: async (_r: string, id: string) => store[id] ?? null,
  } as any;
  const physics = new PhysicsService(players, { getHeight: () => 0 } as any);
  const mana = new ManaService();
  const potions = new PotionsService(players, physics, redis, mana);
  const combat = new CombatService(redis, players, physics, potions, mana);
  const fireballs = new FireballService(players, physics, combat, mana);
  const stomps = new StompService(players, physics, combat, mana);

  const emits: { to: string; event: string; payload: any }[] = [];
  const server = { to: (to: string) => ({ emit: (event: string, payload: unknown) => emits.push({ to, event, payload }) }) } as any;
  const events = (event: string, to?: string) => emits.filter((e) => e.event === event && (!to || e.to === to)).map((e) => e.payload);

  /** High above the ground, in a line along z, where nothing else can be hit. */
  const join = (id: string, z: number, team?: Team, extra: Partial<Player> = {}) =>
    (store[id] = {
      socketId: id, room, username: id, position: new Vector3(0, 200, z), velocity: new Vector3(), team,
      health: 100, isDead: false, kills: 0, deaths: 0, cameraDirection: new Vector3(0, 0, -1), lastHitAt: 0, shieldUp: false,
      ...extra,
    });

  /** `by` throws a fireball along -z, and it flies until it is gone. `during` runs once it is in the air. */
  const fire = async (by: string, during?: () => void) => {
    const now = Date.now();
    const { x, y, z } = store[by].position;
    const id = await fireballs.castFireball(
      { id: by, username: by, rttMs: 0 },
      { roomId: room, origin: { x, y: y - 1.5, z }, direction: { x: 0, y: 0, z: -1 } },
      server, now,
    );
    expect(id).not.toBeNull();
    during?.();
    for (let ms = 50; ms < 6_000; ms += 50) await fireballs.tick(now + ms);
    fireballs.onModuleDestroy();
    jest.advanceTimersByTime(3_000);
  };
  return { store, combat, stomps, potions, server, events, join, fire };
}

describe('no friendly fire', () => {
  it('a fireball flies through a teammate and hits the enemy behind them', async () => {
    const h = harness();
    h.join('me', 0, 'blue');
    h.join('mate', -15, 'blue');
    h.join('enemy', -40, 'orange');
    await h.fire('me');
    expect(h.store.mate.health).toBe(100);
    expect(h.store.enemy.health).toBeLessThan(100);
  });

  it('a blast neither hurts nor pushes teammates beside the enemy, shield or not', async () => {
    const h = harness();
    h.join('me', 0, 'blue');
    h.join('enemy', -30, 'orange');
    h.join('mate', -32, 'blue', { shieldUp: true, cameraDirection: new Vector3(0, 0, 1) });
    await h.fire('me');
    expect(h.store.enemy.health).toBeLessThan(100);
    expect(h.store.mate.health).toBe(100);
    expect(h.events('knockback', 'mate')).toEqual([]);
    expect(h.events('hitBlocked', 'mate')).toEqual([]);
  });

  it('still holds when the caster leaves while the fireball is in the air', async () => {
    const h = harness();
    h.join('me', 0, 'blue');
    h.join('enemy', -40, 'orange');
    h.join('mate', -42, 'blue');
    await h.fire('me', () => { delete h.store.me; });
    expect(h.store.enemy.health).toBeLessThan(100);
    expect(h.store.mate.health).toBe(100);
  });

  it('a stomp hurts only the other side', async () => {
    const h = harness();
    h.join('me', 0, 'orange', { role: 'stomper' });
    h.join('mate', 5, 'orange');
    h.join('enemy', -5, 'blue');
    expect(await h.stomps.stomp(room, { id: 'me', username: 'me' }, h.server)).toBe(true);
    expect(h.store.mate.health).toBe(100);
    expect(h.store.enemy.health).toBeLessThan(100);
  });

  it('poisoned attacks do not poison teammates', async () => {
    const h = harness();
    h.join('me', 0, 'blue', { role: 'stomper' });
    h.join('mate', 5, 'blue');
    h.join('enemy', -5, 'orange');
    (h.potions as any).effects.set('me', { roomId: room, until: { poison: Date.now() + 10_000 } });
    await h.stomps.stomp(room, { id: 'me', username: 'me' }, h.server);
    expect(h.potions.snapshotFor(room, ['mate', 'enemy']).effects.map((e) => e.id)).toEqual(['enemy']);
  });

  it('changes nothing without teams: everyone nearby is hit', async () => {
    const h = harness();
    h.join('me', 0, undefined, { role: 'stomper' });
    h.join('a', 5);
    h.join('b', -5);
    await h.stomps.stomp(room, { id: 'me', username: 'me' }, h.server);
    expect(h.store.a.health).toBeLessThan(100);
    expect(h.store.b.health).toBeLessThan(100);
  });
});

describe('team points', () => {
  const kill = async (h: ReturnType<typeof harness>, by: string) => {
    h.store.enemy.health = 1;
    h.store.enemy.isDead = false;
    await h.stomps.stomp(room, { id: by, username: by }, h.server);
    expect(h.store.enemy.isDead).toBe(true);
  };

  it('adds kills and assists, and keeps them when the player leaves', async () => {
    const h = harness();
    h.join('me', 0, 'blue', { role: 'stomper' });
    h.join('helper', 3, 'blue', { role: 'stomper' });
    h.join('enemy', -5, 'orange');
    h.combat.startTeams(room, h.server);
    await h.stomps.stomp(room, { id: 'helper', username: 'helper' }, h.server);
    await kill(h, 'me');
    const scores = h.combat.teamScoresOf(room)!;
    expect(scores.blue).toBe(h.store.me.score! + POINTS.assist);
    expect(scores.orange).toBe(0);
    expect(h.events('teamScores', room).at(-1)).toEqual(scores);

    h.combat.forgetPlayer('me');
    delete h.store.me;
    expect(h.combat.teamScoresOf(room)).toEqual(scores);

    h.combat.stopRoom(room);
    expect(h.combat.teamScoresOf(room)).toBeUndefined();
  });

  it('are not kept in a free-for-all', async () => {
    const h = harness();
    h.join('me', 0, undefined, { role: 'stomper' });
    h.join('enemy', -5);
    await kill(h, 'me');
    expect(h.store.me.score).toBeGreaterThan(0);
    expect(h.events('teamScores')).toEqual([]);
  });

  it('decide the winner, or a draw', () => {
    expect(leadingTeam({ blue: 200, orange: 150 })).toBe('blue');
    expect(leadingTeam({ blue: 0, orange: 150 })).toBe('orange');
    expect(leadingTeam({ blue: 150, orange: 150 })).toBeNull();
  });
});

describe('a newcomer', () => {
  const side = (blue: number, orange: number) => [
    ...Array(blue).fill({ team: 'blue' }),
    ...Array(orange).fill({ team: 'orange' }),
  ];
  it('joins the smaller team, or the losing one if they are even', () => {
    expect(teamForNewcomer(side(0, 0))).toBe('blue');
    expect(teamForNewcomer(side(1, 0))).toBe('orange');
    expect(teamForNewcomer(side(2, 3), { blue: 900, orange: 0 })).toBe('blue');
    expect(teamForNewcomer(side(2, 2), { blue: 900, orange: 0 })).toBe('orange');
  });
});
