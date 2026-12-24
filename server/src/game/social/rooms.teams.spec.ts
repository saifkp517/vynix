jest.mock('../gateway/game.gateway', () => ({ GameGateway: class GameGateway {} }));
jest.mock('../rooms/rooms.service', () => ({ RoomsService: class RoomsService {} }));
jest.mock('../../accounts/friends.service', () => ({ FriendsService: class FriendsService {} }));

import { RoomsGateway } from './rooms.gateway';
import { TEAM_SIZE, type Team } from '../../../../shared/teams';

function harness(teams: Record<string, Team>, meta: object = {}) {
  const inRoom: Record<string, { team: Team }> = Object.fromEntries(Object.entries(teams).map(([id, team]) => [id, { team }]));
  let queue: Promise<unknown> = Promise.resolve();
  const rooms = {
    exclusive: (change: () => Promise<unknown>) => (queue = queue.then(change)),
    getMeta: () => ({ kind: 'custom', mode: 'teams', hostId: 'host', ...meta }),
  };
  const players = {
    getAllPlayersFromRoom: () => ({ ...inRoom }),
    updatePlayerInRoom: (_r: string, id: string, change: object) => void Object.assign(inRoom[id], change),
  };
  const emit = jest.fn();
  const startMatch = jest.fn();
  const game = { server: { to: () => ({ emit }) }, startMatch };
  const gateway = new RoomsGateway(rooms as any, players as any, {} as any, game as any);
  const socket = (id: string) => ({ id, data: { roomId: '1234', playerId: id } }) as any;
  return { inRoom, emit, startMatch, gateway, socket };
}

const side = (team: Team, n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${team}${i}`, team]));

describe('rooms:setTeam', () => {
  it('moves a player and tells the room', async () => {
    const h = harness({ host: 'blue', guest: 'orange' });
    expect(await h.gateway.setTeam(h.socket('guest'), { team: 'blue' })).toEqual({ ok: true });
    expect(h.inRoom.guest.team).toBe('blue');
    expect(h.emit).toHaveBeenCalledWith('teamChanged', { id: 'guest', team: 'blue' });
  });

  it('gives the last seat to only one of two people', async () => {
    const h = harness({ ...side('blue', TEAM_SIZE - 1), ...side('orange', TEAM_SIZE - 2), a: 'orange', b: 'orange' });
    const replies = await Promise.all(['a', 'b'].map((id) => h.gateway.setTeam(h.socket(id), { team: 'blue' })));
    expect(replies).toEqual([{ ok: true }, { error: 'Blue is full.' }]);
    expect(h.inRoom.b.team).toBe('orange');
  });

  it('refuses a side that is two or more ahead, not counting whoever asks', async () => {
    const h = harness({ ...side('blue', 3), ...side('orange', 1), a: 'orange' });
    expect(await h.gateway.setTeam(h.socket('a'), { team: 'blue' })).toEqual({ error: expect.stringContaining('too far ahead') });
    expect(await h.gateway.setTeam(h.socket('blue0'), { team: 'orange' })).toEqual({ ok: true });
    expect(await h.gateway.setTeam(h.socket('a'), { team: 'blue' })).toEqual({ ok: true }); // 2 against 2 without them
  });

  it('is refused once the match runs, without teams, or for nonsense', async () => {
    const running = harness({ host: 'blue' }, { startTime: 1 });
    expect(await running.gateway.setTeam(running.socket('host'), { team: 'orange' })).toHaveProperty('error');
    const ffa = harness({ host: 'blue' }, { mode: 'ffa' });
    expect(await ffa.gateway.setTeam(ffa.socket('host'), { team: 'orange' })).toHaveProperty('error');
    expect(await ffa.gateway.setTeam(ffa.socket('host'), { team: 'red' })).toHaveProperty('error');
    expect(running.inRoom.host.team).toBe('blue');
  });
});

describe('rooms:start', () => {
  it('needs someone on each side', async () => {
    const h = harness({ host: 'blue', guest: 'blue' });
    expect(await h.gateway.start(h.socket('host'))).toEqual({ error: 'Orange needs at least one player.' });
    await h.gateway.setTeam(h.socket('guest'), { team: 'orange' });
    expect(await h.gateway.start(h.socket('host'))).toEqual({ ok: true });
    expect(h.startMatch).toHaveBeenCalledTimes(1);
  });

  it('does not ask for sides in a free-for-all', async () => {
    const h = harness({ host: 'blue', guest: 'blue' }, { mode: 'ffa' });
    expect(await h.gateway.start(h.socket('host'))).toEqual({ ok: true });
  });
});
