import { Vector3 } from 'three';

const stub = (name: string) => ({ [name]: class {} });
jest.mock('../players/players.service', () => stub('PlayersService'));
jest.mock('../movement/movement.service', () => stub('MovementService'));
jest.mock('../physics/physics.service', () => stub('PhysicsService'));
jest.mock('../combat/combat.service', () => stub('CombatService'));
jest.mock('../combat/fireball.service', () => stub('FireballService'));
jest.mock('../combat/potions.service', () => stub('PotionsService'));
jest.mock('../combat/mana.service', () => stub('ManaService'));
jest.mock('../combat/stomp.service', () => stub('StompService'));
let mockId = 0;
jest.mock('uuid', () => ({ v4: () => `id${mockId++}` }));
jest.mock('../terrain/terrain.service', () => stub('TerrainService'));
jest.mock('../rooms/rooms.service', () => stub('RoomsService'));

import { BotsService } from './bots.service';
import { type Player } from '../players/players.types';
import { countTeams, type Team } from '../../../../shared/teams';

const room = 'room1';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

function harness() {
  const store: Record<string, Player> = {};
  const players = {
    getAllPlayersFromRoom: () => ({ ...store }),
    getEveryoneInRoom: () => ({ ...store }),
    setPlayerInRoom: (p: Player) => void (store[p.playerId] = p),
    deletePlayer: (_r: string, id: string) => void delete store[id],
  };
  const forget = { forgetPlayer: jest.fn(), forgetCaster: jest.fn(), updateTeamScores: jest.fn(), shieldSpawn: jest.fn(), kingOf: jest.fn((): { id: string } | null => null) };
  const physics = {
    getRespawnPosition: () => new Vector3(),
    getSpawnPosition: () => new Vector3(),
    resolveGroundObstacles: (p: Vector3) => p,
    updatePlayerCell: () => {},
    removeFromGrid: jest.fn(),
  };
  const bots = new BotsService(
    players as never, {} as never, physics as never, forget as never, forget as never,
    { getHeight: () => 0 } as never, forget as never, {} as never, forget as never, forget as never,
  );
  // Only who is told about whom matters here, not what the bots do.
  const tickBot = jest.fn();
  (bots as any).tickBot = tickBot;
  const emit = jest.fn();
  const server = { to: () => ({ emit }) } as never;
  const join = (id: string, team?: Team) =>
    (store[id] = { playerId: id, username: id, team, position: new Vector3(), isDead: false } as Player);
  const count = () => countTeams(Object.values(store));
  const wait = () => jest.advanceTimersByTimeAsync(60_000);
  return { bots, store, server, emit, join, count, wait, tickBot, kingOf: forget.kingOf };
}

describe('bots in teams', () => {
  it('fill both sides evenly around a lone player', async () => {
    const h = harness();
    h.join('me', 'blue');
    h.bots.open(room, 'teams', h.server);
    await h.wait();
    expect(h.count()).toEqual({ blue: 3, orange: 3 });
    h.bots.onModuleDestroy();
  });

  it('make room for a real player on their side, and fill in when one leaves', async () => {
    const h = harness();
    h.join('me', 'blue');
    h.bots.open(room, 'teams', h.server);
    await h.wait();

    h.join('friend', 'orange');
    void h.bots.balance(room, h.server);
    await jest.advanceTimersByTimeAsync(1_000); // at once, not after a joining delay
    expect(h.count()).toEqual({ blue: 3, orange: 3 });
    expect(h.store.friend).toBeDefined();
    expect(h.emit).toHaveBeenCalledWith('playerLeft', { id: expect.any(String) });

    delete h.store.friend;
    void h.bots.balance(room, h.server);
    await h.wait();
    expect(h.count()).toEqual({ blue: 3, orange: 3 });
    h.bots.onModuleDestroy();
  });

  it('settle on even sides when people come and go while they are still joining', async () => {
    const h = harness();
    h.join('me', 'blue');
    h.bots.open(room, 'teams', h.server);
    for (const [id, team] of [['a', 'orange'], ['b', 'blue'], ['c', 'orange'], ['d', 'blue'], ['e', 'orange'], ['f', 'blue']] as const) {
      await jest.advanceTimersByTimeAsync(700);
      h.join(id, team);
      void h.bots.balance(room, h.server);
    }
    await h.wait();
    // Four real players on blue, three on orange: one bot evens it out.
    expect(h.count()).toEqual({ blue: 4, orange: 4 });
    expect(Object.values(h.store).filter((p) => p.isBot)).toHaveLength(1);
    h.bots.onModuleDestroy();
  });

  it('are never more than five, however uneven the sides', async () => {
    const h = harness();
    for (let i = 0; i < 9; i++) h.join(`p${i}`, 'blue');
    h.bots.open(room, 'teams', h.server);
    await h.wait();
    expect(h.count()).toEqual({ blue: 9, orange: 5 });
    h.bots.onModuleDestroy();
  });

  it('stop coming when the arena closes', async () => {
    const h = harness();
    h.join('me', 'blue');
    h.bots.open(room, 'teams', h.server);
    for (const id of Object.keys(h.store)) if (id !== 'me') delete h.store[id];
    void h.bots.balance(room, h.server); // replacements are on their way
    h.bots.stopRoom(room);
    await h.wait();
    expect(Object.keys(h.store)).toEqual(['me']);
  });

  it('are there from the start, without being announced', () => {
    const h = harness();
    h.join('me', 'blue');
    h.bots.open(room, 'teams', h.server);
    expect(h.count()).toEqual({ blue: 3, orange: 3 });
    expect(h.emit).not.toHaveBeenCalledWith('roomNotice', expect.anything());
    h.bots.onModuleDestroy();
  });

  it('only take notice of enemies, or of everyone without teams', async () => {
    const h = harness();
    h.join('me', 'blue');
    h.join('mate', 'blue').isBot = true;
    h.join('foe', 'orange');
    (h.bots as any).roomModes.set(room, 'teams');
    // Nobody is too many here.
    (h.bots as any).dismissSurplus = () => {};
    const seen = async () => {
      h.tickBot.mockClear();
      await (h.bots as any).tickRoom(room, h.server);
      return (h.tickBot.mock.calls as any)[0][3].map(([id]: [string]) => id);
    };
    expect(await seen()).toEqual(['foe']);
    for (const p of Object.values(h.store)) p.team = undefined;
    expect(await seen()).toEqual(['me', 'mate', 'foe']); // itself too: tickBot skips that
  });

  it('are told who the king is, and a dead bot lets go of its target', async () => {
    const h = harness();
    Object.assign(h.join('me'), { lifeKills: 4, level: 3 });
    h.join('alive').isBot = true;
    Object.assign(h.join('dead'), { isBot: true, isDead: true });
    h.kingOf.mockReturnValue({ id: 'me' });
    (h.bots as any).dismissSurplus = () => {};
    const targets = (h.bots as any).botTargets as Map<string, string>;
    targets.set('alive', 'me').set('dead', 'me');
    await (h.bots as any).tickRoom(room, h.server);
    expect((h.tickBot.mock.calls as any)[0][6]).toEqual({ id: 'me', hunters: 3 });
    expect([...targets.keys()]).toEqual(['alive']);

    // Easier bots don't gang up, whatever the streak.
    h.store.me.level = 0;
    (h.bots as any).roomLevels.clear();
    await (h.bots as any).tickRoom(room, h.server);
    expect((h.tickBot.mock.calls as any).at(-1)[6]).toEqual({ id: 'me', hunters: 1 });
  });
});
