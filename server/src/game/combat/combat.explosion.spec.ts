import { Vector3 } from 'three';
import { Logger } from '@nestjs/common';

// These services drag in the Redis module, whose ESM-only dependencies jest
// can't load; the tests only need their shapes, supplied as fakes below.
jest.mock('../players/players.service', () => ({ PlayersService: class PlayersService {} }));
jest.mock('../redis/redis.service', () => ({ RedisService: class RedisService {} }));

import { CombatService } from './combat.service';
import { ManaService } from './mana.service';
import { PhysicsService } from '../physics/physics.service';
import { PlayersService } from '../players/players.service';
import { RedisService } from '../redis/redis.service';
import { TerrainService } from '../terrain/terrain.service';
import { type Player, PLAYER_HEIGHT, PLAYER_HITBOX_Y_OFFSET } from '../players/players.types';
import { MANA_MAX, shieldBlockGain } from '../../../../shared/mana';
import { LEVEL_BLAST_RADIUS } from '../../../../shared/levels';
import { DIRECT_HIT_DAMAGE, EXPLOSION_DAMAGE_CENTER, EXPLOSION_DAMAGE_EDGE, explosionDamage, knockbackMagnitude } from './explosion';

/** How much a level 1 blast is stretched; damage and push fall off over the stretched distance. */
const BLAST = LEVEL_BLAST_RADIUS[1];

Logger.overrideLogger(false);

const room = 'room1';

/** An eye-level player whose body centre is at (x, y, z). */
function player(id: string, centre: [number, number, number], extra: Partial<Player> = {}): Player {
  return {
    socketId: id,
    room,
    username: id,
    position: new Vector3(centre[0], centre[1] + PLAYER_HITBOX_Y_OFFSET, centre[2]),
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

function harness(height: (x: number, z: number) => number = () => 0) {
  const health = new Map<string, number>();
  const redis = {
    hIncrBy: jest.fn(async (key: string, _field: string, by: number) => {
      const next = (health.get(key) ?? 100) + by;
      health.set(key, next);
      return next;
    }),
    hSet: jest.fn(async () => undefined),
  } as unknown as RedisService;
  // getPlayerFromRoom serves setShield; tests put the players it should find in `live`.
  const live: Record<string, Player> = {};
  const players = { getPlayerFromRoom: async (_room: string, id: string) => live[id] ?? null } as unknown as PlayersService;
  const physics = new PhysicsService(
    { getAllPlayersFromRoom: async () => ({}) } as unknown as PlayersService,
    { getHeight: height } as unknown as TerrainService,
  );
  const mana = new ManaService();
  const combat = new CombatService(redis, players, physics, { onDeath: () => {}, takeDuePoison: () => [], isInvincible: () => false, poisonOnHit: () => {} } as any, mana);

  const emits: { to: string; event: string; payload: any }[] = [];
  const server = {
    to: (target: string) => ({
      emit: (event: string, payload: unknown) => emits.push({ to: target, event, payload }),
    }),
  } as any;
  const eventsFor = (to: string, event: string) => emits.filter((e) => e.to === to && e.event === event);
  return { combat, server, emits, eventsFor, redis, mana, live };
}

const caster = { id: 'caster', username: 'caster' };

describe('CombatService.resolveExplosion', () => {
  it('damages by distance from the centre and ignores players outside the radius', async () => {
    const { combat, server } = harness();
    const center = new Vector3(0, 5, 0);
    const players = {
      caster: player('caster', [-20, 5, 0]),
      atCenter: player('atCenter', [0, 5, 0]),
      mid: player('mid', [3, 5, 0]),
      edge: player('edge', [6 * BLAST, 5, 0]),
      outside: player('outside', [6 * BLAST + 0.5, 5, 0]),
    };

    const result = await combat.resolveExplosion({ roomId: room, caster, center, directTargetId: null, server, players });

    const damage = Object.fromEntries(result.hits.map((h) => [h.id, h.damage]));
    expect(damage.atCenter).toBe(EXPLOSION_DAMAGE_CENTER);
    expect(damage.mid).toBe(Math.round(explosionDamage(3 / BLAST)));
    expect(damage.edge).toBe(EXPLOSION_DAMAGE_EDGE);
    expect(damage.outside).toBeUndefined();
    expect(result.knockbacks.map((k) => k.id).sort()).toEqual(['atCenter', 'edge', 'mid']);
  });

  it('hits farther out, and harder at the same spot, with reach; the centre is unchanged', async () => {
    const { combat, server } = harness();
    const players = {
      caster: player('caster', [-90, 5, 0]),
      atCenter: player('atCenter', [0, 5, 0]),
      edge: player('edge', [12 * BLAST, 5, 0]),
      outside: player('outside', [12 * BLAST + 0.5, 5, 0]),
    };
    const result = await combat.resolveExplosion({ roomId: room, caster, center: new Vector3(0, 5, 0), directTargetId: null, server, players, reach: 2 });
    expect(result.hits).toEqual([{ id: 'atCenter', damage: EXPLOSION_DAMAGE_CENTER }, { id: 'edge', damage: EXPLOSION_DAMAGE_EDGE }]);
  });

  it('does the full direct-hit damage however far the fireball flew', async () => {
    const { combat, server } = harness();
    jest.spyOn(combat as any, 'tryKill').mockResolvedValue(true); // a direct hit kills
    const players = { caster: player('caster', [-90, 5, 0]), struck: player('struck', [0, 5, 0]) };
    const result = await combat.resolveExplosion({ roomId: room, caster, center: new Vector3(0, 5, 0), directTargetId: 'struck', server, players, reach: 4 });
    expect(result.hits).toEqual([{ id: 'struck', damage: DIRECT_HIT_DAMAGE }]);
  });

  it('gives the direct-hit damage only to the player the fireball struck', async () => {
    const { combat, server } = harness();
    jest.spyOn(combat as any, 'tryKill').mockResolvedValue(true); // a direct hit kills
    const center = new Vector3(0, 5, 0);
    const players = { caster: player('caster', [-30, 5, 0]), struck: player('struck', [1.5, 5, 0]), near: player('near', [-1.5, 5, 0]) };

    const result = await combat.resolveExplosion({ roomId: room, caster, center, directTargetId: 'struck', server, players });

    const damage = Object.fromEntries(result.hits.map((h) => [h.id, h.damage]));
    expect(damage.struck).toBe(DIRECT_HIT_DAMAGE);
    expect(damage.near).toBe(Math.round(explosionDamage(1.5 / BLAST)));
  });

  it('blocks a blast inside a raised shield arc, but not one from behind', async () => {
    // Both targets stand 3 units from the blast and face -z (cameraDirection).
    const center = new Vector3(0, 5, 0);
    const front = harness();
    const inFront = {
      caster: player('caster', [-30, 5, 0]),
      shielded: player('shielded', [0, 5, 3], { shieldUp: true, cameraDirection: new Vector3(0, 0, -1) }),
    };
    const blockedResult = await front.combat.resolveExplosion({ roomId: room, caster, center, directTargetId: null, server: front.server, players: inFront });
    expect(blockedResult.hits).toEqual([]);
    expect(blockedResult.knockbacks).toEqual([]);
    expect(blockedResult.blocked).toEqual(['shielded']);
    expect(front.eventsFor('shielded', 'hitBlocked')).toHaveLength(1);
    expect(front.eventsFor(room, 'shieldHit').map((e) => e.payload)).toEqual([{ id: 'shielded', by: 'caster' }]);
    expect(front.eventsFor('caster', 'youHit')).toHaveLength(0);
    expect(front.eventsFor('shielded', 'knockback')).toHaveLength(0);
    expect(front.eventsFor('shielded', 'hit')).toHaveLength(0);

    // Same shield, facing away from the blast: it lands.
    const back = harness();
    const behind = {
      caster: player('caster', [-30, 5, 0]),
      shielded: player('shielded', [0, 5, 3], { shieldUp: true, cameraDirection: new Vector3(0, 0, 1) }),
    };
    const landed = await back.combat.resolveExplosion({ roomId: room, caster, center, directTargetId: null, server: back.server, players: behind });
    expect(landed.blocked).toEqual([]);
    expect(back.eventsFor(room, 'shieldHit')).toHaveLength(0);
    expect(landed.hits).toEqual([{ id: 'shielded', damage: Math.round(explosionDamage(3 / BLAST)) }]);
    expect(back.eventsFor('shielded', 'knockback')).toHaveLength(1);
  });

  it('gives the shield owner mana for a blocked hit, by damage, and never drops the shield', async () => {
    const { combat, server, eventsFor, mana, live } = harness();
    const center = new Vector3(0, 5, 0);
    const shielded = player('shielded', [0, 5, 3], { shieldUp: true, cameraDirection: new Vector3(0, 0, -1) });
    live.shielded = shielded;
    const players = { caster: player('caster', [-30, 5, 0]), shielded };
    mana.spend(room, 'shielded', 50, server);
    const gain = shieldBlockGain(Math.round(explosionDamage(3 / BLAST)));
    await combat.resolveExplosion({ roomId: room, caster, center, directTargetId: null, server, players });
    expect(mana.manaOf('shielded')).toBeCloseTo(MANA_MAX - 50 + gain, 1);
    // A direct hit earns a full 15.
    expect(shieldBlockGain(DIRECT_HIT_DAMAGE)).toBeCloseTo(15, 5);
    expect(eventsFor(room, 'shieldChanged')).toHaveLength(0);
    expect(eventsFor(room, 'shieldBroken')).toHaveLength(0);
  });

  it('does nothing to a target that terrain stands between the blast and', async () => {
    // A 30-unit-high wall one unit either side of x = 0, ground elsewhere.
    const wall = (x: number) => (Math.abs(x) < 1 ? 30 : 0);
    const center = new Vector3(-2.5, 2, 0);
    const players = { caster: player('caster', [-30, 2, 0]), behindWall: player('behindWall', [2.5, 2, 0]), clear: player('clear', [-2.5, 2, 4]) };

    const walled = harness(wall);
    const blocked = await walled.combat.resolveExplosion({ roomId: room, caster, center, directTargetId: null, server: walled.server, players });
    expect(blocked.hits.map((h) => h.id)).toEqual(['clear']);
    expect(blocked.knockbacks.map((k) => k.id)).toEqual(['clear']);

    // The same layout on flat ground: both are hit, so the wall is what stopped it.
    const open = harness();
    const unblocked = await open.combat.resolveExplosion({ roomId: room, caster, center, directTargetId: null, server: open.server, players });
    expect(unblocked.hits.map((h) => h.id).sort()).toEqual(['behindWall', 'clear']);
  });

  it('never damages the caster, but still knocks them back (rocket jump)', async () => {
    const { combat, server, eventsFor, redis } = harness();
    const center = new Vector3(0, 1, 0);
    const players = { caster: player('caster', [1, 2, 0]) };

    const result = await combat.resolveExplosion({ roomId: room, caster, center, directTargetId: null, server, players });

    expect(result.hits).toEqual([]);
    expect(redis.hIncrBy).not.toHaveBeenCalled();
    expect(eventsFor('caster', 'hit')).toHaveLength(0);
    expect(eventsFor('caster', 'youHit')).toHaveLength(0);

    const push = eventsFor('caster', 'knockback');
    expect(push).toHaveLength(1);
    const { impulse } = push[0].payload;
    const d = center.distanceTo(new Vector3(1, 2, 0));
    expect(Math.hypot(impulse.x, impulse.y, impulse.z)).toBeCloseTo(knockbackMagnitude(d / BLAST), 5);
    expect(impulse.y).toBeGreaterThan(0);
    expect(impulse.x).toBeGreaterThan(0);
  });

  it('queues knockback for bots instead of emitting it, and reports hits to the caster', async () => {
    const { combat, server, eventsFor } = harness();
    const center = new Vector3(0, 5, 0);
    const players = { caster: player('caster', [-30, 5, 0]), bot: player('bot', [2, 5, 0], { isBot: true }) };

    await combat.resolveExplosion({ roomId: room, caster, center, directTargetId: null, server, players });

    expect(eventsFor('bot', 'knockback')).toHaveLength(0);
    expect(combat.takeKnockback('bot')).not.toBeNull();
    expect(combat.takeKnockback('bot')).toBeNull(); // drained
    expect(eventsFor('caster', 'youHit')[0].payload).toMatchObject({ targetId: 'bot', killed: false });
  });
});
