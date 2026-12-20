import { Vector3 } from 'three';
import { Logger } from '@nestjs/common';

jest.mock('../players/players.service', () => ({ PlayersService: class PlayersService {} }));

import { TrapsService } from './traps.service';
import { ManaService } from './mana.service';
import { PlayersService } from '../players/players.service';
import { type Player, PLAYER_HEIGHT } from '../players/players.types';
import { terrainHeight } from '../../../../shared/terrain';
import { STUN_DURATION_MS, TRAP_ARM_MS, TRAP_MAX_ACTIVE } from '../../../../shared/traps';
import { MANA_MAX, TRAP_MANA_COST } from '../../../../shared/mana';

Logger.overrideLogger(false);

const room = 'room1';

/** A player standing on the terrain at (x, z). */
function player(id: string, x: number, z: number, extra: Partial<Player> = {}): Player {
  return {
    socketId: id,
    room,
    username: id,
    position: new Vector3(x, terrainHeight(x, z) + PLAYER_HEIGHT, z),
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
  const mana = new ManaService();
  const traps = new TrapsService(playersService, mana);
  traps.startRoom(room, { to: () => ({ emit: () => undefined, except: () => ({ emit: () => undefined }) }) } as any);
  traps.stopRoom(room); // we drive ticks by hand; startRoom just sets up the list
  (traps as any).traps.set(room, []);

  const emits: { to: string; event: string; payload: any }[] = [];
  const server = {
    to: (target: string) => ({
      except: (skip: string) => ({
        emit: (event: string, payload: unknown) => emits.push({ to: `${target}-except-${skip}`, event, payload }),
      }),
      emit: (event: string, payload: unknown) => emits.push({ to: target, event, payload }),
    }),
  } as any;
  const tick = () => (traps as any).tick(room, server) as Promise<void>;
  return { traps, server, emits, tick, mana };
}

describe('TrapsService', () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] }));
  afterEach(() => jest.useRealTimers());

  it('places a trap for TRAP_MANA_COST, with no cooldown between traps', async () => {
    const { traps, server, emits, mana } = harness({ a: player('a', 0, 0) });
    await traps.place(room, 'a', server);
    await traps.place(room, 'a', server);
    const placed = emits.filter((e) => e.event === 'trapPlaced');
    expect(placed).toHaveLength(2);
    expect(placed[0].to).toBe('a');
    expect(placed[0].payload.trap.armsInMs).toBe(TRAP_ARM_MS);
    expect(mana.manaOf('a')).toBeCloseTo(MANA_MAX - 2 * TRAP_MANA_COST, 5);
  });

  it('places nothing without the mana, and tells the player where they stand', async () => {
    const { traps, server, emits, mana } = harness({ a: player('a', 0, 0) });
    mana.spend(room, 'a', MANA_MAX - TRAP_MANA_COST + 1, server, {});
    emits.length = 0;
    await traps.place(room, 'a', server);
    expect(emits.some((e) => e.event === 'trapPlaced')).toBe(false);
    expect(emits.find((e) => e.event === 'manaChanged')?.payload.mana).toBeLessThan(TRAP_MANA_COST);

    jest.setSystemTime(Date.now() + 1000); // a second of regeneration pays for one
    await traps.place(room, 'a', server);
    expect(emits.filter((e) => e.event === 'trapPlaced')).toHaveLength(1);
  });

  it('keeps one trap per player: placing another removes the old one', async () => {
    const { traps, server, emits } = harness({ a: player('a', 0, 0) });
    expect(TRAP_MAX_ACTIVE).toBe(1);
    for (let i = 0; i <= TRAP_MAX_ACTIVE; i++) await traps.place(room, 'a', server);
    const placed = emits.filter((e) => e.event === 'trapPlaced');
    const removed = emits.filter((e) => e.event === 'trapRemoved');
    expect(placed).toHaveLength(TRAP_MAX_ACTIVE + 1);
    expect(removed).toHaveLength(1);
    expect(removed[0].payload.id).toBe(placed[0].payload.trap.id);
  });

  it('does not spring until armed, and traps never expire', async () => {
    const players = { a: player('a', 0, 0), b: player('b', 1, 0) };
    const { traps, server, emits, tick } = harness(players);
    await traps.place(room, 'a', server);

    jest.setSystemTime(Date.now() + TRAP_ARM_MS - 100);
    await tick();
    expect(traps.isStunned('b')).toBe(false);
    expect(emits.some((e) => e.event === 'trapSprung')).toBe(false);

    // Armed by now; an hour later (well past the old 90s lifetime) it is still there.
    players.b = player('b', 50, 50);
    jest.setSystemTime(Date.now() + 3_600_000);
    await tick();
    expect(emits.some((e) => e.event === 'trapRemoved')).toBe(false);
    players.b = player('b', 1, 0);
    await tick();
    expect(traps.isStunned('b')).toBe(true);
  });

  it('does not let the owner spring their own trap', async () => {
    const { traps, server, emits, tick } = harness({ a: player('a', 0, 0) });
    await traps.place(room, 'a', server);
    await tick();
    expect(emits.some((e) => e.event === 'trapSprung')).toBe(false);
    expect(traps.isStunned('a')).toBe(false);
  });

  it('stuns an enemy inside the radius and removes the trap', async () => {
    const players = { a: player('a', 0, 0), b: player('b', 50, 50) };
    const { traps, server, emits, tick } = harness(players);
    await traps.place(room, 'a', server);
    const trapId = emits.find((e) => e.event === 'trapPlaced')!.payload.trap.id;

    jest.setSystemTime(Date.now() + TRAP_ARM_MS + 1);
    await tick(); // b is far away
    expect(traps.isStunned('b')).toBe(false);

    players.b = player('b', 1, 0);
    await tick();
    expect(traps.isStunned('b')).toBe(true);
    expect(emits.find((e) => e.event === 'youStunned')).toMatchObject({ to: 'b', payload: { durationMs: STUN_DURATION_MS } });
    expect(emits.find((e) => e.event === 'trapSprung')).toMatchObject({
      to: 'a',
      payload: { trapId, victimId: 'b', victimName: 'b' },
    });
    expect(emits.find((e) => e.event === 'trapRemoved')?.payload.id).toBe(trapId);

    jest.setSystemTime(Date.now() + STUN_DURATION_MS + 1);
    expect(traps.isStunned('b')).toBe(false);
  });
});
