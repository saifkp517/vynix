import { Vector3 } from 'three';
import { Logger } from '@nestjs/common';

jest.mock('../players/players.service', () => ({ PlayersService: class PlayersService {} }));
jest.mock('../redis/redis.service', () => ({ RedisService: class RedisService {} }));

import { CombatService } from './combat.service';
import { type Player } from '../players/players.types';

Logger.overrideLogger(false);

const room = 'room1';
const NOW = 1_000_000;
const SECOND = 1000;

function player(id: string, extra: Partial<Player> = {}): Player {
  return {
    socketId: id,
    room,
    username: id,
    position: new Vector3(),
    velocity: new Vector3(),
    health: 40,
    isDead: false,
    kills: 0,
    deaths: 0,
    cameraDirection: new Vector3(0, 0, 1),
    lastHitAt: NOW - 20 * SECOND,
    shieldUp: false,
    ...extra,
  };
}

// Regen as the real combat service runs it, with Redis stood in for by a map
// that applies the same rule as RedisService.healIfAlive.
function harness(list: Player[]) {
  const store = new Map(list.map((p) => [p.socketId, p]));
  const redis = {
    healIfAlive: jest.fn(async (key: string, amount: number, max: number) => {
      const p = store.get(key.split(':')[2]);
      if (!p || p.isDead || p.health <= 0) return -1;
      p.health = Math.min(max, p.health + amount);
      return p.health;
    }),
  };
  const players = { getAllPlayersFromRoom: async () => Object.fromEntries(store) };
  const combat = new CombatService(redis as never, players as never, {} as never, { takeDuePoison: () => [] } as never, {} as never) as any;
  combat.regenIntervals.set(room, setInterval(() => {}, 1e9).unref()); // as startRegen leaves it
  const emits: { to: string; event: string; payload: any }[] = [];
  const server = { to: (to: string) => ({ emit: (event: string, payload: unknown) => emits.push({ to, event, payload }) }) } as any;
  const of = (event: string) => emits.filter((e) => e.event === event);
  return { combat, store, redis, server, emits, of };
}

describe('regen under the player rules, for bots too', () => {
  beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(NOW));
  afterEach(() => jest.restoreAllMocks());

  it('heals a bot like a player and tells the room, but sends the bot no personal healthRegen', async () => {
    const { combat, server, of, store } = harness([player('bot', { isBot: true }), player('human')]);
    await combat.tickRegen(room, server);
    expect(store.get('bot')!.health).toBe(41);
    expect(store.get('human')!.health).toBe(41);
    expect(of('playerHealthChanged').map((e) => e.payload)).toEqual(
      expect.arrayContaining([{ id: 'bot', health: 41 }, { id: 'human', health: 41 }]),
    );
    expect(of('healthRegen').map((e) => e.to)).toEqual(['human']);
    expect(of('playerRegen')).toEqual(expect.arrayContaining([expect.objectContaining({ payload: { id: 'bot', on: true } })]));
  });

  it('waits out the idle delay after a hit, bots included', async () => {
    const { combat, server, store } = harness([
      player('bot', { isBot: true, lastHitAt: NOW - 9_900 }),
      player('human', { lastHitAt: NOW - 9_900 }),
    ]);
    await combat.tickRegen(room, server);
    expect(store.get('bot')!.health).toBe(40);
    expect(store.get('human')!.health).toBe(40);
    (Date.now as jest.Mock).mockReturnValue(NOW + 200);
    await combat.tickRegen(room, server);
    expect(store.get('bot')!.health).toBe(41);
    expect(store.get('human')!.health).toBe(41);
  });

  it('never heals a dead bot, nor one that died after the tick read it', async () => {
    const { combat, server, store, redis, of } = harness([player('dead', { isBot: true, isDead: true, health: 0 })]);
    await combat.tickRegen(room, server);
    expect(redis.healIfAlive).not.toHaveBeenCalled();
    expect(of('playerHealthChanged')).toHaveLength(0);

    // Alive when read, killed before the write lands: redis says no, nothing is sent.
    const late = harness([player('late', { isBot: true })]);
    late.redis.healIfAlive.mockResolvedValueOnce(-1);
    await late.combat.tickRegen(room, late.server);
    expect(late.of('playerHealthChanged')).toHaveLength(0);
    expect(late.of('playerRegen')).toHaveLength(0);
  });

  it('turns the glow off when a healing bot dies, and when it is full, and not twice', async () => {
    const { combat, server, store, of } = harness([player('bot', { isBot: true, health: 99 })]);
    await combat.tickRegen(room, server);
    expect(combat.healingIn(room)).toEqual([]); // reached 100 this tick
    expect(of('playerRegen')).toHaveLength(0);

    const h = harness([player('bot', { isBot: true })]);
    await h.combat.tickRegen(room, h.server);
    expect(h.combat.healingIn(room)).toEqual(['bot']); // what a late joiner is told
    h.store.get('bot')!.isDead = true;
    await h.combat.tickRegen(room, h.server);
    await h.combat.tickRegen(room, h.server);
    expect(h.of('playerRegen').map((e) => e.payload)).toEqual([{ id: 'bot', on: true }, { id: 'bot', on: false }]);
    expect(h.combat.healingIn(room)).toEqual([]);
  });

  it('forgets the glow when a bot leaves or the room ends', async () => {
    const h = harness([player('bot', { isBot: true }), player('b2', { isBot: true })]);
    await h.combat.tickRegen(room, h.server);
    h.combat.forgetPlayer('bot');
    expect(h.combat.healingIn(room)).toEqual(['b2']);
    h.combat.stopRoom(room);
    expect(h.combat.healingIn(room)).toEqual([]);
  });

  it('a tick still running when the room is removed leaves no glow state behind', async () => {
    const h = harness([player('bot', { isBot: true })]);
    h.redis.healIfAlive.mockImplementationOnce(async () => {
      h.combat.stopRoom(room);
      return 41;
    });
    await h.combat.tickRegen(room, h.server);
    expect(h.combat.healingIn(room)).toEqual([]);
    expect(h.of('playerRegen')).toHaveLength(0);
  });
});
