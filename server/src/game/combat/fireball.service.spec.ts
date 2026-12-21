import { Vector3 } from 'three';
import { Logger } from '@nestjs/common';

jest.mock('../players/players.service', () => ({ PlayersService: class PlayersService {} }));
jest.mock('../redis/redis.service', () => ({ RedisService: class RedisService {} }));

import { FireballService, FIREBALL_COOLDOWN_SLACK_MS, FIREBALL_MAX_ORIGIN_DISTANCE } from './fireball.service';
import { CombatService } from './combat.service';
import { ManaService } from './mana.service';
import { PhysicsService } from '../physics/physics.service';
import { PlayersService } from '../players/players.service';
import { TerrainService } from '../terrain/terrain.service';
import { type Player, PLAYER_HITBOX_Y_OFFSET } from '../players/players.types';
import { FIREBALL_MANA_COST, MANA_MAX } from '../../../../shared/mana';
import { FIREBALL_COOLDOWN_MS, FIREBALL_MAX_LIFE_S, FIREBALL_MAX_RANGE, fireballLaunchDirection } from '../../../../shared/fireball';

Logger.overrideLogger(false);

const room = 'room1';

function player(id: string, eye: [number, number, number], extra: Partial<Player> = {}): Player {
  return {
    socketId: id,
    room,
    username: id,
    position: new Vector3(...eye),
    velocity: new Vector3(),
    health: 100,
    isDead: false,
    kills: 0,
    deaths: 0,
    cameraDirection: new Vector3(0, 0, -1),
    lastHitAt: 0,
    shieldUp: false,
    ...extra,
  };
}

function harness(players: Record<string, Player>) {
  const playersService = {
    getPlayerFromRoom: jest.fn(async (_room: string, id: string) => players[id] ?? null),
    getAllPlayersFromRoom: jest.fn(async () => players),
  } as unknown as PlayersService;
  const physics = new PhysicsService(playersService, { getHeight: () => 0 } as unknown as TerrainService);
  const resolveExplosion = jest.fn(async () => ({ hits: [], knockbacks: [], blocked: [] }));
  const combat = { resolveExplosion } as unknown as CombatService;
  const mana = new ManaService();
  const fireballs = new FireballService(playersService, physics, combat, mana);

  const emits: { to: string; event: string; payload: any }[] = [];
  const server = {
    to: (target: string) => ({
      emit: (event: string, payload: unknown) => emits.push({ to: target, event, payload }),
    }),
  } as any;
  return { fireballs, server, emits, resolveExplosion, mana };
}

const cast = (origin: [number, number, number], direction: [number, number, number], clientId = 'c1') => ({
  roomId: room,
  origin: { x: origin[0], y: origin[1], z: origin[2] },
  direction: { x: direction[0], y: direction[1], z: direction[2] },
  clientId,
});

const wizard = { id: 'wiz', username: 'wiz' };

afterEach(() => jest.clearAllTimers());

describe('FireballService casting', () => {
  it('spends mana per cast and refuses a cast it cannot pay for', async () => {
    const { fireballs, server, emits, mana } = harness({ wiz: player('wiz', [0, 10, 0]) });
    const t0 = 1_000_000;

    // Casting as fast as the cooldown allows outpaces regeneration, so it runs dry.
    let casts = 0;
    let now = t0;
    while (casts < 200 && (await fireballs.castFireball(wizard, cast([0, 10, 0], [0, 0, -1], `c${casts}`), server, now)) !== null) {
      casts++;
      now += FIREBALL_COOLDOWN_MS;
    }
    expect(casts).toBeGreaterThanOrEqual(MANA_MAX / FIREBALL_MANA_COST);
    expect(casts).toBeLessThan(200);
    expect(mana.manaOf('wiz', now)).toBeLessThan(FIREBALL_MANA_COST);

    // The refused cast spawned nothing, and the caster was told their real mana.
    expect(emits.filter((e) => e.event === 'fireballSpawned')).toHaveLength(casts);
    const told = emits.filter((e) => e.event === 'manaChanged' && e.to === 'wiz');
    expect(told).toHaveLength(casts + 1);
    expect(told[casts].payload.mana).toBeLessThan(FIREBALL_MANA_COST);

    // Regeneration pays for the next one.
    expect(await fireballs.castFireball(wizard, cast([0, 10, 0], [0, 0, -1], 'later'), server, now + 10_000)).not.toBeNull();
    fireballs.onModuleDestroy();
  });

  it('does not spend mana on a cast the cooldown or the shield refuses', async () => {
    const { fireballs, server, mana } = harness({ wiz: player('wiz', [0, 10, 0], { shieldUp: true }) });
    expect(await fireballs.castFireball(wizard, cast([0, 10, 0], [0, 0, -1]), server, 1_000_000)).toBeNull();
    expect(mana.manaOf('wiz', 1_000_000)).toBe(MANA_MAX);
    fireballs.onModuleDestroy();
  });

  it('rejects a cast made before the cooldown is over, and accepts it afterwards', async () => {
    const { fireballs, server, emits } = harness({ wiz: player('wiz', [0, 10, 0]) });
    const t0 = 1_000_000;

    expect(await fireballs.castFireball(wizard, cast([0, 10, 0], [0, 0, -1], 'a'), server, t0)).not.toBeNull();
    expect(await fireballs.castFireball(wizard, cast([0, 10, 0], [0, 0, -1], 'b'), server, t0 + 300)).toBeNull();
    expect(await fireballs.castFireball(wizard, cast([0, 10, 0], [0, 0, -1], 'c'), server, t0 + FIREBALL_COOLDOWN_MS - FIREBALL_COOLDOWN_SLACK_MS - 5)).toBeNull();
    expect(await fireballs.castFireball(wizard, cast([0, 10, 0], [0, 0, -1], 'd'), server, t0 + FIREBALL_COOLDOWN_MS)).not.toBeNull();

    const spawned = emits.filter((e) => e.event === 'fireballSpawned');
    expect(spawned.map((e) => e.payload.clientId)).toEqual(['a', 'd']);
    fireballs.onModuleDestroy();
  });

  it('rejects casts from a shielded or dead caster', async () => {
    const shielded = harness({ wiz: player('wiz', [0, 10, 0], { shieldUp: true }) });
    expect(await shielded.fireballs.castFireball(wizard, cast([0, 10, 0], [0, 0, -1]), shielded.server)).toBeNull();

    const dead = harness({ wiz: player('wiz', [0, 10, 0], { isDead: true }) });
    expect(await dead.fireballs.castFireball(wizard, cast([0, 10, 0], [0, 0, -1]), dead.server)).toBeNull();
  });

  it('pulls a far-off origin back to near the caster', async () => {
    const { fireballs, server, emits } = harness({ wiz: player('wiz', [0, 10, 0]) });
    await fireballs.castFireball(wizard, cast([100, 10, 0], [0, 0, -1]), server);
    const { origin } = emits.find((e) => e.event === 'fireballSpawned')!.payload;
    expect(Math.hypot(origin.x, origin.y - 10, origin.z)).toBeCloseTo(FIREBALL_MAX_ORIGIN_DISTANCE, 5);
    fireballs.onModuleDestroy();
  });
});

describe('FireballService flight', () => {
  it('detonates on the player it reaches, without tunnelling, even across a coarse tick', async () => {
    const target = player('target', [0, 1.5 + PLAYER_HITBOX_Y_OFFSET, -40]);
    const { fireballs, server, emits, resolveExplosion } = harness({
      wiz: player('wiz', [0, 3, 0]),
      target,
    });
    const t0 = 2_000_000;
    // Shot down -z, straight at the target's body.
    const aim = fireballLaunchDirection({ x: 0, y: 1.6, z: 0 }, { x: 0, y: 1.5, z: -40 }, { x: 0, y: 0, z: 0 });
    await fireballs.castFireball({ ...wizard, isBot: true }, cast([0, 1.6, 0], [aim.x, aim.y, aim.z]), server, t0);

    // Ticks 0.25 s apart: each step is 11 units long, more than the target's
    // 3-unit width, so only a swept test (not a point test) can find it.
    for (const ms of [250, 500, 750]) {
      await fireballs.tick(t0 + ms);
      expect(resolveExplosion).not.toHaveBeenCalled();
    }
    await fireballs.tick(t0 + 1000);
    expect(resolveExplosion).toHaveBeenCalledTimes(1);
    const call = (resolveExplosion.mock.calls[0] as any[])[0];
    expect(call.directTargetId).toBe('target');
    expect(call.center.z).toBeLessThan(-37);
    expect(call.center.z).toBeGreaterThan(-42);
    expect(emits.find((e) => e.event === 'fireballExploded')).toBeTruthy();
    fireballs.onModuleDestroy();
  });

  it.each([
    [15, 1.5, 1.33],
    [45, 2.5, 1],
    [60, 3, 0.83],
    [120, 4, 0.5],
  ])('widens and weakens the blast with the distance flown: %i units, about x%f wide, x%f strong', async (z, expected, strong) => {
    const { fireballs, server, emits, resolveExplosion } = harness({
      wiz: player('wiz', [0, 100, 0]), // above the treetops
      target: player('target', [0, 100 + PLAYER_HITBOX_Y_OFFSET, -z]),
    });
    const t0 = 6_000_000;
    await fireballs.castFireball({ ...wizard, isBot: true }, cast([0, 100, 0], [0, 0, -1]), server, t0);
    await fireballs.tick(t0 + 4000);
    const { reach, power } = (resolveExplosion.mock.calls[0] as any[])[0];
    expect(Math.abs(power - strong)).toBeLessThan(0.05);
    expect(Math.abs(reach - expected)).toBeLessThan(0.1); // it goes off at the target's near side
    expect(emits.find((e) => e.event === 'fireballExploded')!.payload.reach).toBe(reach);
    fireballs.onModuleDestroy();
  });

  it('detonates on the ground', async () => {
    const { fireballs, server, resolveExplosion } = harness({ wiz: player('wiz', [0, 3, 0]) });
    const t0 = 3_000_000;
    // Aimed down at about 30 degrees: lands within a second on flat ground at y = 0.
    await fireballs.castFireball({ ...wizard, isBot: true }, cast([0, 3, 0], [0, -0.5, -0.866]), server, t0);
    await fireballs.tick(t0 + 1000);
    expect(resolveExplosion).toHaveBeenCalledTimes(1);
    const call = (resolveExplosion.mock.calls[0] as any[])[0];
    expect(call.directTargetId).toBeNull();
    expect(call.center.y).toBeLessThan(1);
    expect(call.center.y).toBeGreaterThan(-1);
    fireballs.onModuleDestroy();
  });

  it('flies straight, and a shot into the sky fizzles out at its maximum range', async () => {
    const { fireballs, server, emits, resolveExplosion } = harness({ wiz: player('wiz', [0, 100, 0]) });
    const t0 = 5_000_000; // from above the treetops, which would stop it
    await fireballs.castFireball({ ...wizard, isBot: true }, cast([0, 100, 0], [0, 0.6, -0.8]), server, t0);
    await fireballs.tick(t0 + FIREBALL_MAX_LIFE_S * 1000 - 100);
    expect(emits.some((e) => e.event === 'fireballExploded')).toBe(false);
    await fireballs.tick(t0 + FIREBALL_MAX_LIFE_S * 1000);
    const { payload } = emits.find((e) => e.event === 'fireballExploded')!;
    expect(payload.fizzled).toBe(true);
    expect(payload.point.y).toBeCloseTo(100 + 0.6 * FIREBALL_MAX_RANGE);
    expect(payload.point.z).toBeCloseTo(-0.8 * FIREBALL_MAX_RANGE);
    expect(resolveExplosion).not.toHaveBeenCalled();
    fireballs.onModuleDestroy();
  });

  it('never hits the caster directly', async () => {
    const { fireballs, server, resolveExplosion } = harness({ wiz: player('wiz', [0, 1.5 + PLAYER_HITBOX_Y_OFFSET, 0]) });
    const t0 = 4_000_000;
    // Straight through the caster's own body, then on into the sky.
    await fireballs.castFireball({ ...wizard, isBot: true }, cast([0, 1.5, 2], [0, 0, -1]), server, t0);
    await fireballs.tick(t0 + 200);
    expect(resolveExplosion).not.toHaveBeenCalled();
    fireballs.onModuleDestroy();
  });
});
