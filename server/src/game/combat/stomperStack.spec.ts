// Health boxes stack health past 100, for both roles (shared/potions.ts).
import { Vector3 } from 'three';
import { Logger } from '@nestjs/common';

jest.mock('../players/players.service', () => ({ PlayersService: class PlayersService {} }));
jest.mock('../redis/redis.service', () => ({ RedisService: class RedisService {} }));

import { CombatService } from './combat.service';
import { ManaService } from './mana.service';
import { PotionsService } from './potions.service';
import { PhysicsService } from '../physics/physics.service';
import { type Player, PLAYER_HITBOX_Y_OFFSET } from '../players/players.types';
import { terrainHeight } from '../../../../shared/terrain';
import { LEVEL_2_STREAK, LEVEL_3_STREAK } from '../../../../shared/levels';
import { healthBar } from '../../../../shared/healthBar';
import {
  DROPS_PER_DEATH,
  DROP_LIFETIME_MS,
  HEAL_AMOUNT,
  SPILL_SCATTER_MAX,
  SPILL_SCATTER_MIN,
  STACK_SPILL_MAX_BOXES,
  spillAmounts,
  type PotionBox,
} from '../../../../shared/potions';

Logger.overrideLogger(false);

const room = 'room1';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());
const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

function harness() {
  const store: Record<string, Player> = {};
  const byKey = (k: string) => store[k.split(':')[2]] as any;
  const redis = {
    watch: async () => {},
    unwatch: async () => {},
    hGet: async (k: string, field: string) => String(byKey(k)?.[field]),
    hSet: async (k: string, fields: Record<string, string>) => {
      const p = byKey(k);
      if (!p) return;
      for (const [f, v] of Object.entries(fields)) {
        if (f === 'health' || f === 'lastHitAt') (p as any)[f] = Number(v);
        else if (f === 'isDead') p.isDead = v === 'true';
      }
    },
    hIncrBy: async (k: string, field: string, by: number) => ((byKey(k)[field] = byKey(k)[field] + by)),
    // As the Redis script: nothing is added at or past the cap, so a stack is never lowered.
    healIfAlive: async (k: string, amount: number, max: number) => {
      const p = byKey(k);
      if (!p || p.isDead || p.health <= 0) return -1;
      if (p.health >= max) return p.health;
      return (p.health = Math.min(max, p.health + amount));
    },
    multi: () => {
      const ops: (() => void)[] = [];
      return {
        hincrby: (k: string, f: string, by: number) => ops.push(() => (byKey(k)[f] += by)),
        hset: (k: string, f: string, v: string) => ops.push(() => ((byKey(k) as any)[f] = f === 'isDead' ? v === 'true' : Number(v))),
        exec: async () => ops.map((op) => op()),
      };
    },
  } as any;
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

  let spawned = 0;
  const join = (id: string, extra: Partial<Player> = {}) => {
    spawned++;
    return (store[id] = {
      socketId: id, room, username: id, position: new Vector3(5000 + spawned * 100, 50, 5000), velocity: new Vector3(),
      health: 100, isDead: false, kills: 0, deaths: 0, cameraDirection: new Vector3(0, 0, -1), lastHitAt: 0, shieldUp: false,
      ...extra,
    });
  };
  const stand = (id: string, box: PotionBox) => store[id].position.set(box.x, box.y + PLAYER_HITBOX_Y_OFFSET, box.z);
  const away = (id: string) => store[id].position.set(9000, 50, 9000 + Math.random() * 100);
  const boxes = () => potions.boxesIn(room).filter((b) => b.type === 'heal');
  const state = () => (potions as any).rooms.get(room);
  /** A heal box (worth `amount`, or the usual) at a spot nobody is. */
  const place = (x = 0, z = 0, amount?: number): PotionBox => (potions as any).addBox(state(), 'heal', x, z, undefined, amount);
  /** `id` takes `count` boxes at once, each worth `amount` (or the usual). */
  const take = async (id: string, count = 1, amount?: number) => {
    state().boxes.clear();
    const first = place(0, 0, amount);
    for (let i = 1; i < count; i++) place(0, 0, amount);
    stand(id, first);
    await pass(150);
    away(id);
    await pass(150);
  };
  /** Direct hit from `by`, or a stomp of `damage`. */
  const hit = (by: string, target: string, extra: object = {}) => {
    const p = store[target].position;
    const center = new Vector3(p.x, p.y - PLAYER_HITBOX_Y_OFFSET, p.z);
    return combat.resolveExplosion({
      roomId: room, caster: { id: by, username: by }, center, directTargetId: target, server,
      players: { [target]: { ...store[target], position: p.clone() } }, ...extra,
    });
  };
  const regen = () => (combat as any).tickRegen(room, server);
  const peakOf = (id: string): number => (potions as any).stacks.get(id)?.peak ?? 0;

  potions.startRoom(room, server);
  return { store, potions, combat, server, events, join, stand, away, boxes, place, take, hit, regen, peakOf, state };
}

describe('stacking', () => {
  it.each(['stomper', 'wizard'] as const)('lets a %s go past 100 with every box', async (role) => {
    const h = harness();
    h.join('p', { role });
    await h.take('p');
    await h.take('p');
    expect(h.store.p.health).toBe(100 + 2 * HEAL_AMOUNT);
    expect(h.peakOf('p')).toBe(150);
    expect(h.events('healthRegen', 'p').pop()).toEqual({ id: 'p', health: 150 });
    expect(h.events('playerHealthChanged', room).pop()).toEqual({ id: 'p', health: 150 });
    h.store.p.health = 90;
    await h.take('p');
    expect(h.store.p.health).toBe(115);
  });

  it('adds up two boxes picked up at once', async () => {
    const h = harness();
    h.join('s', { role: 'stomper', health: 250 });
    await h.take('s', 2);
    expect(h.store.s.health).toBe(300);
    expect(h.boxes()).toHaveLength(0);
    expect(h.events('potionTaken')).toHaveLength(2);
  });

  it('is worth the box own amount, for both roles', async () => {
    const h = harness();
    h.join('s', { role: 'stomper' });
    h.join('w', { role: 'wizard', health: 20 });
    await h.take('s', 1, 40);
    await h.take('w', 1, 40);
    expect(h.store.s.health).toBe(140);
    expect(h.store.w.health).toBe(60);
  });

  it('puts a box back when they died first', async () => {
    const h = harness();
    h.join('s', { role: 'stomper', health: 0, isDead: true });
    h.stand('s', h.place());
    await pass(300);
    expect(h.boxes()).toHaveLength(1);
    expect(h.peakOf('s')).toBe(0);
  });

  it('marks the box taken before the first await', async () => {
    const h = harness();
    h.join('s', { role: 'stomper' });
    const box = h.place();
    const taking = (h.potions as any).take(room, h.state(), 's', h.store.s, h.state().boxes.get(box.id), h.server);
    expect(h.boxes()).toHaveLength(0);
    await taking;
  });
});

describe('direct hits on a stack', () => {
  it('takes 100 from a stomper at 300 and kills one at 100', async () => {
    const h = harness();
    h.join('wiz');
    h.join('s', { role: 'stomper', health: 300 });
    h.join('t', { role: 'stomper', health: 100 });
    await h.hit('wiz', 's');
    expect(h.store.s.health).toBe(200);
    expect(h.store.s.isDead).toBe(false);
    await h.hit('wiz', 't');
    expect(h.store.t.isDead).toBe(true);
  });
});

describe('a level 3 wizard', () => {
  it('takes 300 with a direct hit', async () => {
    const h = harness();
    h.join('wiz');
    (h.combat as any).streaks.set('wiz', LEVEL_3_STREAK);
    h.join('big', { role: 'wizard', health: 350 });
    h.join('s', { role: 'stomper', health: 300 });
    await h.hit('wiz', 'big');
    expect(h.store.big.health).toBe(50);
    expect(h.store.big.isDead).toBe(false);
    await h.hit('wiz', 's');
    expect(h.store.s.isDead).toBe(true);
  });

  it('triples splash too, and leaves level 2 as it was', async () => {
    const h = harness();
    h.join('wiz');
    h.join('p', { health: 1000 });
    const dealt = async (streak: number) => {
      (h.combat as any).streaks.set('wiz', streak);
      const before = h.store.p.health;
      await h.hit('wiz', 'p', { directTargetId: null });
      return before - h.store.p.health;
    };
    expect(await dealt(0)).toBe(30);
    expect(await dealt(LEVEL_2_STREAK)).toBe(36);
    expect(await dealt(LEVEL_3_STREAK)).toBe(90);
  });
});

describe('regeneration', () => {
  it('never adds above 100 and never lowers a stack', async () => {
    const h = harness();
    h.join('stack', { role: 'stomper', health: 300 });
    h.join('hurt', { role: 'stomper', health: 99 });
    h.join('wiz', { health: 40 });
    await h.regen();
    expect(h.store.stack.health).toBe(300);
    expect(h.store.hurt.health).toBe(100);
    expect(h.store.wiz.health).toBeGreaterThan(40);
    await h.regen();
    expect(h.store.hurt.health).toBe(100);
    expect(h.events('healthRegen', 'stack')).toEqual([]);
  });
});

describe('the spill', () => {
  it('is a quarter of the stack, and nothing when there is no stack or it rounds to nothing', () => {
    expect(spillAmounts(600)).toEqual([25, 25, 25, 25, 25]);
    expect(spillAmounts(100)).toEqual([]);
    expect(spillAmounts(50)).toEqual([]);
    expect(spillAmounts(103)).toEqual([]); // floor(3 * 0.25) = 0
    expect(spillAmounts(130)).toEqual([7]); // floor(30 * 0.25) = 7, one box
    expect(spillAmounts(2100)).toEqual([63, 63, 63, 63, 62, 62, 62, 62]); // 500 in 8: remainder over the first
  });

  it.each([101, 115, 130, 200, 233, 600, 1000, 2000, 5003, 100_000])('adds up exactly for a peak of %i', (peak) => {
    const spill = Math.floor((peak - 100) * 0.25);
    const amounts = spillAmounts(peak);
    expect(amounts.reduce((a, b) => a + b, 0)).toBe(spill);
    expect(amounts.length).toBe(spill === 0 ? 0 : Math.min(STACK_SPILL_MAX_BOXES, Math.ceil(spill / HEAL_AMOUNT)));
    expect(amounts.length).toBeLessThanOrEqual(8);
    if (amounts.length) expect(Math.max(...amounts) - Math.min(...amounts)).toBeLessThanOrEqual(1);
    expect(amounts.every((a) => Number.isInteger(a) && a > 0)).toBe(true);
  });

  async function die(h: ReturnType<typeof harness>, id: string, killer = 'killer') {
    h.store[id].health = 1;
    await h.hit(killer, id);
    expect(h.store[id].isDead).toBe(true);
  }

  it.each(['stomper', 'wizard'] as const)('of a %s is a quarter of the peak even when the stack was worn down first', async (role) => {
    const h = harness();
    h.join('killer');
    h.join('s', { role, health: 100 });
    for (let i = 0; i < 20; i++) await h.take('s'); // 600
    expect(h.peakOf('s')).toBe(600);
    h.store.s.health = 130; // worn down by hits
    await die(h, 's');
    const added = h.events('potionsAdded', room).pop().spots as PotionBox[];
    const spilled = added.filter((b) => b.amount !== undefined);
    expect(spilled.map((b) => b.amount)).toEqual([25, 25, 25, 25, 25]);
    expect(added).toHaveLength(DROPS_PER_DEATH[1] + 5);
    expect(added.every((b) => b.type === 'heal')).toBe(true);
    // The normal drop is still the usual size.
    expect(added.filter((b) => b.amount === undefined)).toHaveLength(DROPS_PER_DEATH[1]);
    for (const box of spilled) {
      const at = h.store.s.position;
      const d = Math.hypot(box.x - at.x, box.z - at.z);
      expect(d).toBeGreaterThan(SPILL_SCATTER_MIN - 2); // a tree may nudge it
      expect(d).toBeLessThan(SPILL_SCATTER_MAX + 2);
    }
    // The late joiner sees the amounts too, and they vanish after 20 s like other drops.
    expect(h.potions.boxesIn(room).filter((b) => b.amount === 25)).toHaveLength(5);
    await pass(DROP_LIFETIME_MS + 200);
    expect(h.boxes()).toHaveLength(0);
  });

  it('spills at most 8 boxes, worth exactly the spill', async () => {
    const h = harness();
    h.join('killer');
    h.join('s', { role: 'stomper', health: 100 });
    h.store.s.health = 100;
    (h.potions as any).stacks.set('s', { roomId: room, peak: 2100, life: 0 }); // 500 spills
    await die(h, 's');
    const spilled = (h.events('potionsAdded', room).pop().spots as PotionBox[]).filter((b) => b.amount !== undefined);
    expect(spilled).toHaveLength(8);
    expect(spilled.reduce((a, b) => a + b.amount!, 0)).toBe(500);
  });

  it('drops no mana boxes, and no spill from anyone who never stacked', async () => {
    const h = harness();
    h.join('killer');
    h.join('w', { role: 'wizard' });
    h.join('s', { role: 'stomper' });
    await die(h, 'w');
    await die(h, 's');
    for (const added of h.events('potionsAdded', room)) {
      expect(added.spots.every((b: PotionBox) => b.type === 'heal' && b.amount === undefined)).toBe(true);
    }
    expect(h.potions.boxesIn(room).some((b) => (b.type as string) === 'mana')).toBe(false);
  });

  it('forgets the peak after death, between rooms and when a player leaves', async () => {
    const h = harness();
    h.join('killer');
    h.join('s', { role: 'stomper' });
    for (let i = 0; i < 8; i++) await h.take('s');
    expect(h.peakOf('s')).toBe(300);
    await die(h, 's');
    expect(h.peakOf('s')).toBe(0);

    // Their next life starts clean: no spill for a stack they no longer have.
    h.store.s.isDead = false;
    h.store.s.health = 100;
    const before = h.events('potionsAdded', room).length;
    await die(h, 's');
    const again = h.events('potionsAdded', room).slice(before).pop().spots as PotionBox[];
    expect(again.some((b) => b.amount !== undefined)).toBe(false);

    (h.potions as any).stacks.set('s', { roomId: room, peak: 400, life: 3 });
    h.potions.forgetPlayer('s');
    expect(h.peakOf('s')).toBe(0);
    (h.potions as any).stacks.set('s', { roomId: room, peak: 400, life: 3 });
    h.potions.stopRoom(room);
    expect(h.peakOf('s')).toBe(0);
  });

  it('leaves no peak behind for a pickup that finishes after the death', async () => {
    const h = harness();
    h.join('killer');
    h.join('s', { role: 'stomper', health: 400 });
    (h.potions as any).stacks.set('s', { roomId: room, peak: 400, life: 0 });
    const box = h.place();
    // The pickup began (and Redis said yes) before the killing hit; its answer lands after.
    const redis = (h.potions as any).redisService;
    const heal = redis.healIfAlive;
    let release!: () => void;
    redis.healIfAlive = async (...args: unknown[]) => {
      const result = await heal(...args);
      await new Promise<void>((r) => (release = r));
      return result;
    };
    const taking = (h.potions as any).take(room, h.state(), 's', { ...h.store.s }, h.state().boxes.get(box.id), h.server);
    await Promise.resolve();
    await Promise.resolve();
    h.potions.onDeath(room, 's', 1, h.store.s.position, h.server);
    release();
    await taking;
    expect(h.peakOf('s')).toBe(0);
  });
});

describe('box capacity', () => {
  it('the worst case, 20 players dying at once with the biggest stacks, is within what the client draws', () => {
    const perDeath = DROPS_PER_DEATH[3] + STACK_SPILL_MAX_BOXES;
    const mapBoxes = 6;
    expect(20 * perDeath + mapBoxes).toBeLessThanOrEqual(512); // CAPACITY in PotionBoxes.tsx
  });
});

describe('the bar maths', () => {
  it.each([
    [60, 0.6, 0],
    [100, 1, 0],
    [150, 0.5, 1],
    [200, 1, 1],
    [600, 1, 5],
    [0, 0, 0],
    [-5, 0, 0],
    [201, 0.01, 2],
  ])('%i health: bar %f, %i pips', (health, fill, pips) => {
    const bar = healthBar(health);
    expect(bar.fill).toBeCloseTo(fill, 5);
    expect(bar.pips).toBe(pips);
  });
});
