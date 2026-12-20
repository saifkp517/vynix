import { Vector3 } from 'three';

// The service's collaborators are replaced by plain mocks below; stub their
// modules so the Redis-backed ones are never loaded.
const stub = (name: string) => ({ [name]: class {} });
jest.mock('../players/players.service', () => stub('PlayersService'));
jest.mock('../movement/movement.service', () => stub('MovementService'));
jest.mock('../physics/physics.service', () => stub('PhysicsService'));
jest.mock('../combat/combat.service', () => stub('CombatService'));
jest.mock('../combat/fireball.service', () => stub('FireballService'));
jest.mock('../combat/potions.service', () => stub('PotionsService'));
jest.mock('../combat/traps.service', () => stub('TrapsService'));
jest.mock('../combat/mana.service', () => stub('ManaService'));
jest.mock('uuid', () => ({ v4: () => 'test-id' }));
jest.mock('../terrain/terrain.service', () => stub('TerrainService'));
jest.mock('../rooms/rooms.service', () => stub('RoomsService'));

import { BotsService } from './bots.service';
import { type Player } from '../players/players.types';

const room = 'room1';

function player(id: string, x: number, z: number, look: Vector3, extra: Partial<Player> = {}): Player {
  return {
    socketId: id,
    room,
    username: id,
    position: new Vector3(x, 2, z),
    velocity: new Vector3(),
    health: 100,
    isDead: false,
    kills: 0,
    deaths: 0,
    cameraDirection: look,
    lastHitAt: 0,
    shieldUp: false,
    ...extra,
  } as Player;
}

function harness(mana: number) {
  const combat = { setShield: jest.fn(async () => {}), isStunned: jest.fn(() => false) };
  const traps = { place: jest.fn(async () => {}) };
  const manaService = { canSpend: jest.fn((_id: string, amount: number) => mana >= amount) };
  const potions = { nearestSpot: jest.fn(() => ({ x: 0, z: 0 })) };
  const physics = { isPathOccluded: jest.fn(() => false) };
  const svc = new BotsService(
    {} as never,
    {} as never,
    physics as never,
    combat as never,
    {} as never,
    {} as never,
    potions as never,
    {} as never,
    manaService as never,
    traps as never,
  );
  const state = {
    shieldUntil: 0,
    shieldMinUntil: 0,
    nextShieldAt: 0,
    nextTrapAt: 0,
  };
  return { svc: svc as any, combat, traps, state, physics };
}

const server = {} as never;

describe('bot shield', () => {
  const bot = player('bot', 0, 0, new Vector3(0, 0, 1));
  // An enemy 20 units away aiming straight at the bot.
  const aimer = player('enemy', 0, 20, new Vector3(0, 0, -1));
  const entities: [string, Player][] = [['bot', bot], ['enemy', aimer]];

  it('raises against an aimer when out of mana and faces them', async () => {
    const { svc, combat, state } = harness(0);
    const facing = await svc.updateShield(room, 'bot', bot, bot.position, state, entities, 1000, false, 0.15, server);
    expect(combat.setShield).toHaveBeenCalledWith(room, 'bot', true, server);
    expect(facing.z).toBeGreaterThan(0.99);
    expect(state.shieldUntil).toBeGreaterThanOrEqual(1000 + 1500);
  });

  it('ignores an enemy that is not aiming at the bot', async () => {
    const { svc, combat, state } = harness(0);
    const away: [string, Player][] = [['bot', bot], ['enemy', player('enemy', 0, 20, new Vector3(0, 0, 1))]];
    expect(await svc.updateShield(room, 'bot', bot, bot.position, state, away, 1000, false, 1, server)).toBeNull();
    expect(combat.setShield).not.toHaveBeenCalled();
  });

  it('holds past the minimum, then drops once expired and waits out a cooldown', async () => {
    const { svc, combat, state } = harness(100);
    const up = { ...bot, shieldUp: true } as Player;
    state.shieldUntil = 2000;
    state.shieldMinUntil = 1500;
    expect(await svc.updateShield(room, 'bot', up, up.position, state, entities, 1600, false, 0, server)).not.toBeNull();
    expect(combat.setShield).not.toHaveBeenCalled();
    expect(await svc.updateShield(room, 'bot', up, up.position, state, entities, 2100, false, 0, server)).toBeNull();
    expect(combat.setShield).toHaveBeenCalledWith(room, 'bot', false, server);
    expect(state.nextShieldAt).toBeGreaterThan(2100);
  });

  it('lowers early to cast once the minimum hold has passed', async () => {
    const { svc, combat, state } = harness(100);
    const up = { ...bot, shieldUp: true } as Player;
    state.shieldUntil = 9000;
    state.shieldMinUntil = 1500;
    await svc.updateShield(room, 'bot', up, up.position, state, entities, 1200, true, 0, server);
    expect(combat.setShield).not.toHaveBeenCalled();
    await svc.updateShield(room, 'bot', up, up.position, state, entities, 1600, true, 0, server);
    expect(combat.setShield).toHaveBeenCalledWith(room, 'bot', false, server);
  });
});

describe('bot traps', () => {
  const bot = player('bot', 0, 0, new Vector3(0, 0, 1));
  const chaser = player('enemy', 0, 20, new Vector3(0, 0, -1));
  const entities: [string, Player][] = [['bot', bot], ['enemy', chaser]];

  it('drops one behind it when fleeing a chaser, then respects the rate limit', async () => {
    const { svc, traps, state } = harness(100);
    await svc.maybeDropTrap(room, 'bot', bot.position, state, entities, 1000, 'flee', server);
    expect(traps.place).toHaveBeenCalledTimes(1);
    expect(state.nextTrapAt).toBeGreaterThanOrEqual(1000 + 15_000);
    await svc.maybeDropTrap(room, 'bot', bot.position, state, entities, 2000, 'flee', server);
    expect(traps.place).toHaveBeenCalledTimes(1);
  });

  it('does not drop one when nobody is chasing or it cannot pay', async () => {
    const lone = harness(100);
    await lone.svc.maybeDropTrap(room, 'bot', bot.position, lone.state, [['bot', bot]], 1000, 'flee', server);
    expect(lone.traps.place).not.toHaveBeenCalled();
    const broke = harness(2);
    await broke.svc.maybeDropTrap(room, 'bot', bot.position, broke.state, entities, 1000, 'flee', server);
    expect(broke.traps.place).not.toHaveBeenCalled();
  });
});
