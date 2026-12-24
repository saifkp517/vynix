import { Logger } from '@nestjs/common';
import { Vector3 } from 'three';

import { SPAWN_SHIELD_MS } from '../../../../shared/spawnShield';
import { type Player } from '../players/players.types';
import { arena, type Arena, type FakeSocket } from './arena.testing';

Logger.overrideLogger(false);

const SECOND = 1000;

describe('a player who has just spawned', () => {
  let w: Arena;
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    w = arena();
  });
  afterEach(() => {
    w.close();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });
  const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

  async function two() {
    const a = await w.enter();
    const b = await w.enter();
    const roomId = a.last('roomAssigned').roomId as string;
    return { a, b, roomId, pa: w.playerOf(a.playerId)!, pb: w.playerOf(b.playerId)! };
  }
  /** Blasts `victim` from right beside them. */
  const blast = (caster: Player, victim: Player) =>
    w.combat.resolveExplosion({
      roomId: victim.room, caster: { id: caster.playerId, username: caster.username },
      center: victim.position.clone().add(new Vector3(0.5, -1.5, 0)), directTargetId: victim.playerId,
      server: w.server as never, players: { [victim.playerId]: victim },
    });
  const step = (socket: FakeSocket, player: Player, dx: number, extra: object = { moving: true }) =>
    w.gateway.handleUpdatePositionAndCamera(w.real(socket), {
      roomId: player.room, position: player.position.clone().add(new Vector3(dx, 0, 0)),
      velocity: new Vector3(), cameraDirection: new Vector3(0, 0, -1), ...extra,
    });

  it('can be neither hurt nor pushed until 3 s after their own first step', async () => {
    const { a, b, pa, pb } = await two();
    expect(a.got('spawnShield')).toContainEqual({ id: b.playerId, up: true });
    await pass(60 * SECOND); // no limit while they don't move
    step(b, pb, 0, { moving: false }); // looking around
    expect(blast(pa, pb)).toEqual({ hits: [], knockbacks: [], blocked: [] });
    expect(b.got('knockback')).toEqual([]);

    step(b, pb, 0.5);
    await pass(SPAWN_SHIELD_MS - 100);
    step(b, pb, 0.5); // later steps don't start it over
    expect(blast(pa, pb).hits).toEqual([]);
    await pass(200);
    expect(a.last('spawnShield')).toEqual({ id: b.playerId, up: false });
    expect(blast(pa, pb).hits).toHaveLength(1);
    expect(pb.health).toBeLessThan(100);
  });

  it('starts it too if the client walks off without saying so', async () => {
    const { b, pa, pb } = await two();
    for (let i = 0; i < 6; i++) {
      step(b, pb, 1, {});
      await pass(100);
    }
    await pass(SPAWN_SHIELD_MS);
    expect(blast(pa, pb).hits).toHaveLength(1);
  });

  it('loses it by attacking', async () => {
    const { b, roomId, pa, pb } = await two();
    w.gateway.handleCastFireball(w.real(b), {
      roomId, origin: pb.position, direction: { x: 0, y: 1, z: 0 }, clientId: 'x',
    } as never);
    expect(pb.spawnShield).toBeUndefined();
    expect(blast(pa, pb).hits).toHaveLength(1);

    w.gateway.handleSlam(w.real(w.server.sockets.sockets.get([...w.server.rooms.get(pa.playerId)!][0])!), { roomId });
    expect(pa.spawnShield).toBeUndefined();
  });

  it('gets it on every respawn, bots too', async () => {
    const { a, pa, pb } = await two();
    await pass(60 * SECOND);
    const bot = Object.values(w.players.getAllPlayersFromRoom(pa.room)).find((p) => p.isBot)!;
    for (const victim of [pb, bot]) {
      w.kill({ id: a.playerId, username: 'a' }, victim.playerId);
      expect(victim.isDead).toBe(true);
      await pass(5 * SECOND);
      expect(victim).toMatchObject({ isDead: false, health: 100 });
      expect(blast(pa, victim).hits).toEqual([]);
    }
  });

  it('gets it after coming back in a new body, not after a short drop', async () => {
    const { b, roomId, pa, pb } = await two();
    pb.spawnShield = undefined;
    const token = b.resumeToken;
    w.drop(b);
    await pass(10 * SECOND);
    const again = w.connect();
    w.resume(again, roomId, token);
    expect(pb.spawnShield).toBeUndefined();
    expect(blast(pa, pb).hits).toHaveLength(1);
    pb.health = 100;
    pb.isDead = false;

    w.drop(again);
    await pass(30 * SECOND);
    const third = w.connect();
    w.resume(third, roomId, token);
    expect(third.last('spawnShield')).toEqual({ id: pb.playerId, up: true });
    expect(blast(pa, pb).hits).toEqual([]);
  });

  it('is told where they are when they claim to be elsewhere', async () => {
    const { a, b, pb } = await two();
    const before = pb.position.clone();
    step(b, pb, 0.5);
    a.log = [];
    step(b, pb, 80);
    expect(pb.position.distanceTo(before)).toBeLessThan(1);
    expect(b.last('positionCorrection').position.x).toBeCloseTo(before.x + 0.5);
    expect(a.got('playerMoved').every((m) => Math.abs(m.position.x - before.x) < 1)).toBe(true);
    step(b, pb, NaN);
    expect(pb.position.x).not.toBeNaN();
  });

  it('is not moved by messages from the dead', async () => {
    const { a, b, pb } = await two();
    w.kill({ id: a.playerId, username: 'a' }, b.playerId);
    const lay = pb.position;
    step(b, pb, 1);
    expect(pb.position).toBe(lay);
  });
});
