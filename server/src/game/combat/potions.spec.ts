import { Vector3 } from 'three';
import { Logger } from '@nestjs/common';

// These services drag in the Redis module, whose ESM-only dependencies jest
// can't load; the tests only need their shapes, supplied as fakes below.
jest.mock('../players/players.service', () => ({ PlayersService: class PlayersService {} }));
jest.mock('../redis/redis.service', () => ({ RedisService: class RedisService {} }));

import { CombatService } from './combat.service';
import { ManaService } from './mana.service';
import { PotionsService, passesBox } from './potions.service';
import { PhysicsService } from '../physics/physics.service';
import { type Player, PLAYER_HITBOX_Y_OFFSET } from '../players/players.types';
import { LEVEL_2_STREAK, LEVEL_3_STREAK } from '../../../../shared/levels';
import { terrainHeight } from '../../../../shared/terrain';
import { MAP_POTION_COUNT, MAP_POTION_FIRST_SPAWN_MS, MAP_POTION_RESPAWN_MS, POTION_FLOAT_HEIGHT, type PotionBox, type PotionType } from '../../../../shared/potions';

Logger.overrideLogger(false);

const room = 'room1';
const key = (id: string) => `player:${room}:${id}`;

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

/** Lets `ms` pass, running the pickup ticks and timers along the way. */
const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

function harness() {
  // The fake Redis writes straight into these records.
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
    if (!p) throw new Error(`write to a player who left: ${k}`);
    return (p[field] = (p[field] ?? 0) + by);
  };
  const redis = {
    watch: async () => {},
    unwatch: async () => {},
    hGet: async (k: string, field: string) => String(byKey(k)?.[field]),
    hSet: async (k: string, fields: Record<string, string>) => write(k, fields),
    hIncrBy: async (k: string, field: string, by: number) => add(k, field, by),
    healIfAlive: async (k: string, amount: number, max: number) => {
      const p = byKey(k);
      // As the Redis script: nothing is added at or past the cap, so a stack is never lowered.
      if (!p || p.isDead || p.health <= 0) return -1;
      if (p.health >= max) return p.health;
      return (p.health = Math.min(max, p.health + amount));
    },
    multi: () => {
      const ops: (() => void)[] = [];
      return {
        hincrby: (k: string, f: string, by: number) => ops.push(() => add(k, f, by)),
        hset: (k: string, f: string, v: string) => ops.push(() => write(k, { [f]: v })),
        exec: async () => ops.map((op) => op()),
      };
    },
  } as any;
  // A read is a copy, as from Redis.
  const players = {
    getAllPlayersFromRoom: async () =>
      Object.fromEntries(Object.entries(store).map(([id, p]) => [id, { ...p, position: p.position.clone() }])),
    getPlayerFromRoom: async (_r: string, id: string) => store[id] ?? null,
  } as any;
  const physics = new PhysicsService(players, { getHeight: terrainHeight } as any);
  const mana = new ManaService();
  const potions = new PotionsService(players, physics, redis);
  const combat = new CombatService(redis, players, physics, potions, mana);

  const emits: { to: string; event: string; payload: any }[] = [];
  const server = { to: (to: string) => ({ emit: (event: string, payload: unknown) => emits.push({ to, event, payload }) }) } as any;
  const events = (event: string, to?: string) => emits.filter((e) => e.event === event && (!to || e.to === to)).map((e) => e.payload);

  /** A player far from everything, unless put somewhere. */
  let spawned = 0;
  const join = (id: string, extra: Partial<Player> = {}) => {
    spawned++;
    return (store[id] = {
      socketId: id, room, username: id, position: new Vector3(5000 + spawned * 100, 50, 5000), velocity: new Vector3(),
      health: 100, isDead: false, kills: 0, deaths: 0, cameraDirection: new Vector3(0, 0, -1), lastHitAt: 0, shieldUp: false,
      ...extra,
    });
  };
  /** Stands a player on a box. */
  const stand = (id: string, box: PotionBox) => store[id].position.set(box.x, box.y + PLAYER_HITBOX_Y_OFFSET, box.z);
  const away = (id: string) => store[id].position.set(9000, 50, 9000 + Math.random() * 100);
  const boxes = (type?: PotionType) => potions.boxesIn(room).filter((b) => !type || b.type === type);
  /** Puts a box of `type` somewhere nobody is. */
  const place = (type: PotionType, x = 0, z = 0): PotionBox => {
    const state = (potions as any).rooms.get(room);
    state.boxes.clear();
    return (potions as any).addBox(state, type, x, z);
  };
  /** Gives a player a map potion's effect by having them take one. */
  const drink = async (id: string, type: PotionType) => {
    stand(id, place(type, 400, 400));
    await pass(150);
    away(id);
    await pass(150);
  };

  /** A fireball from `by` bursting on `target`: splash, since a direct hit would kill. */
  const shoot = (by: string, target: string, extra: object = {}) => {
    const p = store[target].position;
    const center = new Vector3(p.x, p.y - PLAYER_HITBOX_Y_OFFSET, p.z);
    return combat.resolveExplosion({
      roomId: room, caster: { id: by, username: by }, center, directTargetId: null, server,
      players: { [target]: { ...store[target], position: p.clone() } }, ...extra,
    });
  };
  /** One beat of poison and regen, `ms` later. */
  const poisonAfter = async (ms: number) => {
    await pass(ms);
    await (combat as any).tickRegen(room, server);
  };
  const setStreak = (id: string, streak: number) => (combat as any).streaks.set(id, streak);

  potions.startRoom(room, server);
  return { store, potions, combat, mana, server, events, join, stand, away, boxes, place, drink, shoot, poisonAfter, setStreak };
}

describe('drops on death', () => {
  it.each([
    [1, 0, 2],
    [2, LEVEL_2_STREAK, 3],
    [3, LEVEL_3_STREAK, 5],
  ])('a level %i victim drops that many health boxes, and no mana boxes', async (level, streak, each) => {
    const h = harness();
    h.join('killer');
    h.join('victim', { health: 1 });
    h.setStreak('victim', streak);
    expect(h.combat.levelOf('victim')).toBe(level);
    const at = h.store.victim.position.clone();

    await h.shoot('killer', 'victim');

    const dropped = h.events('potionsAdded', room)[0].spots;
    expect(dropped).toHaveLength(each);
    expect(dropped.every((b: PotionBox) => b.type === 'heal' && b.amount === undefined)).toBe(true);
    expect(h.boxes('heal')).toHaveLength(each);
    for (const box of h.boxes('heal')) {
      // On the ground, however high the victim was, and near where they died.
      expect(box.y).toBeCloseTo(terrainHeight(box.x, box.z) + POTION_FLOAT_HEIGHT);
      expect(Math.hypot(box.x - at.x, box.z - at.z)).toBeLessThan(8);
    }
  });
});

describe('pickup', () => {
  it('gives one box to one of two players standing on it', async () => {
    const h = harness();
    h.join('a', { health: 50 });
    h.join('b', { health: 50 });
    const box = h.place('heal');
    h.stand('a', box);
    h.stand('b', box);
    await pass(600);
    expect(h.store.a.health + h.store.b.health).toBe(125);
    expect(h.events('potionTaken')).toHaveLength(1);
    expect(h.boxes()).toHaveLength(0);
  });

  it('catches a player who passed over a box between two ticks, but not one flying far above', async () => {
    const h = harness();
    h.join('runner', { health: 50 });
    h.join('flyer', { health: 50 });
    const box = h.place('heal');
    const eye = box.y + PLAYER_HITBOX_Y_OFFSET;
    h.store.runner.position.set(box.x - 4, eye, box.z);
    h.store.flyer.position.set(box.x - 4, eye + 20, box.z);
    await pass(150);
    h.store.runner.position.set(box.x + 4, eye, box.z);
    h.store.flyer.position.set(box.x + 4, eye + 20, box.z);
    await pass(150);
    expect(h.store.runner.health).toBe(75);
    expect(h.store.flyer.health).toBe(50);
    expect(passesBox({ x: -4, y: 0, z: 9 }, { x: 4, y: 0, z: 9 }, { x: 0, y: 0, z: 0 })).toBe(false);
  });

  it('pulls in a box from nearby, but not from farther off', async () => {
    const h = harness();
    h.join('near', { health: 50 });
    h.join('far', { health: 50 });
    const box = h.place('heal');
    const eye = box.y + PLAYER_HITBOX_Y_OFFSET;
    h.store.far.position.set(box.x + 9, eye, box.z);
    await pass(150);
    expect(h.boxes('heal')).toHaveLength(1);
    h.store.near.position.set(box.x + 7, eye, box.z);
    await pass(150);
    expect(h.store.near.health).toBe(75);
    expect(h.store.far.health).toBe(50);
  });

  it('heals past full, and two boxes at once add up', async () => {
    const h = harness();
    h.join('a', { health: 95 });
    h.stand('a', h.place('heal'));
    await pass(150);
    expect(h.store.a.health).toBe(120);
    expect(h.events('healthRegen', 'a')).toEqual([{ id: 'a', health: 120 }]);

    h.store.a.health = 30;
    h.away('a');
    await pass(150);
    const state = (h.potions as any).rooms.get(room);
    const first = h.place('heal');
    (h.potions as any).addBox(state, 'heal', first.x, first.z);
    h.stand('a', first);
    await pass(150);
    expect(h.store.a.health).toBe(80);
    expect(h.boxes()).toHaveLength(0);
  });

  it('does not heal the dead, even if they die as they take the box', async () => {
    const h = harness();
    h.join('a', { health: 0, isDead: true });
    h.stand('a', h.place('heal'));
    await pass(300);
    expect(h.store.a.health).toBe(0);
    expect(h.boxes()).toHaveLength(1);

    // Read as alive by the tick, dead by the time of the write.
    const box = h.boxes()[0];
    const state = (h.potions as any).rooms.get(room);
    await (h.potions as any).take(room, state, 'a', { ...h.store.a, isDead: false, health: 30 }, state.boxes.get(box.id), h.server);
    expect(h.store.a.health).toBe(0);
    expect(h.boxes()).toHaveLength(1);
    expect(h.events('potionTaken')).toHaveLength(0);
  });

  it('gives a box to a full wizard, and to one with no role', async () => {
    const h = harness();
    h.join('a', { role: 'wizard' });
    h.join('b');
    for (const id of ['a', 'b']) {
      h.stand(id, h.place('heal'));
      await pass(300);
      expect(h.boxes('heal')).toHaveLength(0);
      expect(h.store[id].health).toBe(125);
      h.away(id);
    }
  });
});

describe('expiry and respawn', () => {
  it('removes an uncollected drop after 20 s', async () => {
    const h = harness();
    h.join('killer');
    h.join('victim', { health: 1 });
    await h.shoot('killer', 'victim');
    const ids = h.boxes('heal').map((b) => b.id);
    await pass(19_000);
    expect(h.boxes('heal')).toHaveLength(2);
    await pass(1_500);
    expect(h.boxes('heal')).toHaveLength(0);
    expect(h.events('potionsRemoved', room).flatMap((p) => p.spotIds).sort()).toEqual(ids.sort());
  });

  it('starts with every speed and poison box, and adds invincibility later', async () => {
    const h = harness();
    h.join('a');
    expect(h.boxes('speed')).toHaveLength(MAP_POTION_COUNT.speed);
    expect(h.boxes('poison')).toHaveLength(MAP_POTION_COUNT.poison);
    expect(h.boxes('invincible')).toHaveLength(0);
    await pass(MAP_POTION_FIRST_SPAWN_MS.invincible! - 1_000);
    expect(h.boxes('invincible')).toHaveLength(0);
    await pass(1_000);
    expect(h.boxes('invincible')).toHaveLength(MAP_POTION_COUNT.invincible);
  });

  it.each([
    ['speed', MAP_POTION_RESPAWN_MS.speed],
    ['poison', MAP_POTION_RESPAWN_MS.poison],
    ['invincible', MAP_POTION_RESPAWN_MS.invincible],
  ] as const)('replaces a taken %s box somewhere else after %i ms', async (type, delay) => {
    const h = harness();
    h.join('a');
    const box = h.place(type);
    h.stand('a', box);
    await pass(150);
    h.away('a');
    expect(h.boxes(type)).toHaveLength(0);
    await pass(delay - 1_000);
    expect(h.boxes(type)).toHaveLength(0);
    await pass(1_000);
    const [next] = h.boxes(type);
    expect(next.id).not.toBe(box.id);
    expect(Math.hypot(next.x - box.x, next.z - box.z)).toBeGreaterThan(1);
  });

  it('keeps nothing once the room is gone', async () => {
    const h = harness();
    h.join('a');
    await h.drink('a', 'speed');
    h.potions.stopRoom(room);
    expect(h.boxes()).toHaveLength(0);
    expect(h.potions.speedMultiplier('a')).toBe(1);
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('speed', () => {
  it('lasts 10 s', async () => {
    const h = harness();
    h.join('a');
    await h.drink('a', 'speed');
    expect(h.potions.speedMultiplier('a')).toBe(1.4);
    expect(h.potions.snapshotFor(room, ['a']).effects).toMatchObject([{ id: 'a', effect: 'speed' }]);
    await pass(10_000);
    expect(h.potions.speedMultiplier('a')).toBe(1);
  });
});

describe('poison', () => {
  async function poisoned() {
    const h = harness();
    h.join('poisoner');
    h.join('victim');
    await h.drink('poisoner', 'poison');
    await h.shoot('poisoner', 'victim');
    return { h, afterHit: h.store.victim.health };
  }

  it('does 4 HP a second for 5 s, through a raised shield', async () => {
    const { h, afterHit } = await poisoned();
    h.store.victim.shieldUp = true;
    for (let i = 1; i <= 5; i++) {
      await h.poisonAfter(1_000);
      expect(h.store.victim.health).toBe(afterHit - 4 * i);
    }
    await h.poisonAfter(1_000);
    expect(h.store.victim.health).toBe(afterHit - 20);
    expect(h.store.victim.lastHitAt).toBeGreaterThan(0);
    expect(h.events('poisonTick', room)).toEqual(Array(5).fill({ id: 'victim', damage: 4 }));
    // The victim's own bar, without the impact effects of 'hit'.
    expect(h.events('healthRegen', 'victim')).toHaveLength(5);
    expect(h.events('hit', 'victim')).toHaveLength(1);
  });

  it('restarts on another hit instead of stacking', async () => {
    const { h } = await poisoned();
    await h.poisonAfter(1_000);
    await h.poisonAfter(1_000);
    h.store.victim.health = 100;
    await h.shoot('poisoner', 'victim');
    const afterHit = h.store.victim.health;
    for (let i = 0; i < 8; i++) await h.poisonAfter(1_000);
    expect(h.store.victim.health).toBe(afterHit - 20);
  });

  it('credits a kill to the poisoner, even a dead one, with no style bonus', async () => {
    const { h } = await poisoned();
    h.join('helper');
    h.store.victim.health = 100;
    await h.shoot('helper', 'victim');
    h.store.poisoner.isDead = true;
    h.store.victim.health = 3;
    await h.poisonAfter(1_000);
    expect(h.store.victim.isDead).toBe(true);
    expect(h.store.poisoner.kills).toBe(1);
    const [death] = h.events('playerDead', room);
    expect(death).toMatchObject({ killerSocketId: 'poisoner', victimSocketId: 'victim', bonuses: [] });
    expect(death.assisters.map((a: any) => a.id)).toEqual(['helper']);
    expect((h.combat as any).streaks.get('poisoner')).toBe(1);
    expect(h.boxes('heal')).toHaveLength(2);
  });

  it('is dropped when the poisoner leaves, and when the victim leaves', async () => {
    for (const leaver of ['poisoner', 'victim']) {
      const { h, afterHit } = await poisoned();
      h.potions.forgetPlayer(leaver, h.server);
      h.combat.forgetPlayer(leaver);
      delete h.store[leaver];
      await h.poisonAfter(2_000);
      if (leaver === 'poisoner') expect(h.store.victim.health).toBeGreaterThanOrEqual(afterHit);
      expect(h.potions.snapshotFor(room, ['victim']).effects).toEqual([]);
    }
  });

  it('is not caught from a blast a shield stopped, nor from your own', async () => {
    const h = harness();
    h.join('poisoner');
    h.join('victim', { shieldUp: true });
    await h.drink('poisoner', 'poison');
    const p = h.store.victim.position;
    const result = await h.shoot('poisoner', 'victim', {
      center: new Vector3(p.x, p.y - PLAYER_HITBOX_Y_OFFSET, p.z - 2),
    });
    expect(result.blocked).toEqual(['victim']);
    await h.shoot('poisoner', 'poisoner');
    expect(h.potions.snapshotFor(room, ['victim', 'poisoner']).effects.map((e) => e.effect)).toEqual(['poison']);
  });
});

describe('wizard kill bonus', () => {
  it.each([
    ['victim', ['directHit']],
    [null, []],
  ])('is for direct hits only, not splash (struck: %s)', async (directTargetId, bonuses) => {
    const h = harness();
    h.join('wiz');
    h.join('victim');
    h.store.victim.health = 3;
    await h.shoot('wiz', 'victim', { directTargetId });
    expect(h.events('playerDead', room)[0]).toMatchObject({ victimSocketId: 'victim', bonuses });
  });
});

describe('invincibility', () => {
  it('stops fireball and stomp damage but not the push', async () => {
    const h = harness();
    h.join('a');
    h.join('b');
    await h.drink('a', 'invincible');
    await h.drink('b', 'poison');
    const fireball = await h.shoot('b', 'a');
    const stomp = await h.shoot('b', 'a', { baseDamage: () => 50, throughCover: true, directTargetId: null });
    expect(fireball.hits).toEqual([]);
    expect(stomp.hits).toEqual([]);
    expect(fireball.knockbacks).toHaveLength(1);
    expect(h.store.a.health).toBe(100);
    expect(h.potions.snapshotFor(room, ['a']).effects.map((e) => e.effect)).toEqual(['invincible']);
    await pass(10_000);
    await h.shoot('b', 'a');
    expect(h.store.a.health).toBeLessThan(100);
  });

  it('stops the damage of poison already in them', async () => {
    const h = harness();
    h.join('a');
    h.join('b');
    await h.drink('b', 'poison');
    await h.shoot('b', 'a');
    await h.drink('a', 'invincible');
    const health = h.store.a.health;
    await h.poisonAfter(1_000);
    await h.poisonAfter(1_000);
    expect(h.store.a.health).toBe(health);
  });
});

describe('death', () => {
  it('clears the dead player’s effects and the poison in them', async () => {
    const h = harness();
    h.join('killer');
    h.join('victim');
    await h.drink('killer', 'poison');
    await h.drink('victim', 'speed');
    await h.shoot('killer', 'victim');
    h.store.victim.health = 1;
    await h.shoot('killer', 'victim');
    expect(h.store.victim.isDead).toBe(true);
    expect(h.potions.speedMultiplier('victim')).toBe(1);
    expect(h.potions.snapshotFor(room, ['victim']).effects).toEqual([]);
    for (const effect of ['speed', 'poisoned']) {
      expect(h.events('playerEffect', room)).toContainEqual({ id: 'victim', effect, durationMs: 0 });
    }
  });
});
