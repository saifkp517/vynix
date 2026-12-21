import { Logger } from '@nestjs/common';
import type { Server } from 'socket.io';
import { Vector3 } from 'three';

// PlayersService drags in the Redis module, whose ESM-only dependencies jest can't load.
jest.mock('../players/players.service', () => ({ PlayersService: class PlayersService {} }));

import { MovementService } from './movement.service';
import { PhysicsService } from '../physics/physics.service';
import { PlayersService } from '../players/players.service';
import { TerrainService } from '../terrain/terrain.service';

Logger.overrideLogger(false);

const ROOM = '1234';
const still = new Vector3();
const at = (x: number) => new Vector3(x, 0, 50);

describe('MovementService', () => {
  let sent: { to: string; event: string; data: any }[];
  let saved: Record<string, any>;
  let physics: PhysicsService;
  let movement: MovementService;
  const server = {
    to: (to: string) => ({ emit: (event: string, data: any) => sent.push({ to, event, data }) }),
  } as unknown as Server;
  const move = (id: string, x: number) => movement.move(server, ROOM, { id, username: id }, at(x), still, still);
  const events = (event: string) => sent.filter((s) => s.event === event).map((s) => [s.to, s.data.id]);

  beforeEach(() => {
    sent = [];
    saved = {};
    const players = {
      updatePlayerInRoom: async (_: string, id: string, p: any) => void (saved[id] = { username: id, ...saved[id], ...p }),
      getPlayerFromRoom: async (_: string, id: string) => saved[id] ?? null,
      getAllPlayersFromRoom: async () => saved,
    } as unknown as PlayersService;
    physics = new PhysicsService(players, { getHeight: () => 0 } as unknown as TerrainService);
    movement = new MovementService(players, physics, { moved: () => {} } as never);
  });

  it('tells both players once when they get too far apart', async () => {
    await move('a', 50);
    await move('b', 60);
    sent = [];
    await move('b', 450); // a respawn far away
    await move('b', 451);
    expect(events('playerOutOfRange').sort()).toEqual([['a', 'b'], ['b', 'a']]);
    expect(events('playerMoved')).toEqual([]);
  });

  it('says nothing about range while they stay nearby', async () => {
    await move('a', 50);
    await move('b', 60);
    await move('b', 150); // next cell, still a neighbour
    expect(events('playerOutOfRange')).toEqual([]);
  });

  it('shows a silent player to whoever comes into range, unless dead', async () => {
    await move('bot', 50);
    await move('corpse', 60);
    saved.corpse.isDead = true;
    await move('a', 450);
    sent = [];
    await move('a', 150);
    expect(events('playerMoved').sort()).toEqual([['a', 'bot'], ['bot', 'a'], ['corpse', 'a']]);
  });

  it('sends the move before saving, so a quit cannot overtake it', async () => {
    await move('a', 50);
    await move('b', 60);
    sent = [];
    const pending = move('b', 61);
    expect(events('playerMoved')).toEqual([['a', 'b']]);
    await pending;
  });

  it('never crosses rooms', async () => {
    await move('a', 50);
    physics.updatePlayerCell('9999', 'b', at(50));
    sent = [];
    await move('b', 450); // b changed rooms: 'a' was never near them here
    await move('a', 51);
    expect(sent).toEqual([]);
  });

  it('puts everyone alive on the radar, in whole units', async () => {
    await move('a', 50.4);
    await move('b', -449.6);
    await move('c', 0);
    saved.c.isDead = true;
    sent = [];
    await movement.sendRadar(server, ROOM);
    expect(sent).toEqual([{ to: ROOM, event: 'radar', data: [['a', 50, 50], ['b', -450, 50]] }]);
  });
});
