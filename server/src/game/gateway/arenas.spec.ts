import { Logger } from '@nestjs/common';
import { Vector3 } from 'three';

import { BOT_LEAVE_WAIT_MS } from '../bots/bots.constants';
import { IDLE_KICK_MS } from '../rooms/rooms.constants';
import { arena, type Arena, type FakeSocket } from './arena.testing';

Logger.overrideLogger(false);

const MINUTE = 60_000;

describe('arenas without an end', () => {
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
  const roomOf = (socket: FakeSocket) => socket.last('roomAssigned').roomId as string;
  const botsIn = (roomId: string) => Object.values(w.players.getEveryoneInRoom(roomId)).filter((p) => p.isBot);
  const leave = (socket: FakeSocket) => w.gateway.handleCancelMatchmaking(w.real(socket));
  const enterMany = async (n: number, mode = 'ffa') => {
    const sockets: FakeSocket[] = [];
    for (let i = 0; i < n; i++) sockets.push(await w.enter(undefined, mode));
    return sockets;
  };

  it('starts at once for one player, and goes on long after the old ten minutes', async () => {
    const one = await w.enter();
    const roomId = roomOf(one);
    expect(one.last('gameStarted')).toEqual({ startTime: expect.any(Number) });
    await pass(100);
    expect(botsIn(roomId).length).toBeLessThanOrEqual(1); // they come one at a time
    await pass(MINUTE);
    expect(botsIn(roomId)).toHaveLength(5);

    await pass(30 * MINUTE);
    expect(w.rooms.getMeta(roomId)).not.toBeNull();
    expect(w.playerOf(one.playerId)).not.toBeNull();
    expect(one.got('gameOver')).toEqual([]);
  });

  it('closes once no real player is left, those away included', async () => {
    const [a, b] = await enterMany(2);
    const roomId = roomOf(a);
    await pass(MINUTE);
    await leave(a);
    w.drop(b);
    await pass(30_000);
    expect(w.rooms.getMeta(roomId)).not.toBeNull(); // b may still come back
    await pass(31_000);
    expect(w.rooms.getMeta(roomId)).toBeNull();
    expect(w.players.countPlayers(roomId)).toBe(0);
  });

  it('gives all 20 seats to real players: bots go as they come, and return as they leave', async () => {
    const [first] = await enterMany(1);
    await pass(MINUTE);
    const roomId = roomOf(first);
    const others = await enterMany(11);
    await pass(1000);
    expect(botsIn(roomId)).toHaveLength(3); // 12 real players
    others.push(...(await enterMany(8)));
    await pass(1000);
    expect(botsIn(roomId)).toHaveLength(0);
    expect(new Set([first, ...others].map(roomOf))).toEqual(new Set([roomId]));

    const next = await w.enter(); // the 21st
    expect(roomOf(next)).not.toBe(roomId);

    // Someone who drops keeps their seat, and still counts as a real player.
    for (const socket of others.slice(0, 5)) w.drop(socket);
    await pass(30_000);
    expect(botsIn(roomId)).toHaveLength(0);
    expect(roomOf(await w.enter())).not.toBe(roomId);
    await pass(31_000);
    await pass(MINUTE);
    expect(botsIn(roomId)).toHaveLength(0); // 15 left
    for (const socket of others.slice(5, 8)) await leave(socket);
    await pass(MINUTE);
    expect(botsIn(roomId)).toHaveLength(3); // 12 left
  });

  it('sends newcomers to the busiest arena with space', async () => {
    const all = await enterMany(21);
    const full = roomOf(all[0]);
    const second = roomOf(all[20]);
    expect(second).not.toBe(full);
    await leave(all[3]);
    expect(roomOf(await w.enter())).toBe(full); // 19 beats 1
    expect(roomOf(await w.enter())).toBe(second);
  });

  it('takes out a dead bot first, then the worst one that is not fighting, and waits 30 s at most', async () => {
    const [first] = await enterMany(1);
    const roomId = roomOf(first);
    await enterMany(9);
    await pass(MINUTE);
    const bots = botsIn(roomId);
    expect(bots).toHaveLength(5);
    const fight = (on: boolean) => bots.forEach((b) => (b.lastFoughtAt = on ? Date.now() + 10 * MINUTE : 0));
    bots.forEach((b, i) => (b.score = 500 - i * 100));
    const gone = () => bots.filter((b) => !w.playerOf(b.playerId));

    bots[0].isDead = true;
    await enterMany(1); // 11: one too many
    await pass(500);
    expect(gone()).toEqual([bots[0]]);

    await enterMany(1);
    await pass(500);
    expect(gone()).toEqual([bots[0], bots[4]]); // the lowest score

    fight(true);
    await enterMany(1);
    await pass(BOT_LEAVE_WAIT_MS - 1000);
    expect(gone()).toHaveLength(2);
    await pass(1500);
    expect(gone()).toEqual([bots[0], bots[3], bots[4]]);
  });

  it('says so when the server is full, and lets those inside move', async () => {
    const all = await enterMany(40);
    const late = await w.enter();
    expect(late.got('roomAssigned')).toEqual([]);
    expect(late.last('matchmakingRejected')).toEqual({ message: expect.stringContaining('full') });
    await w.findMatch(all[0], { mode: 'teams', resumeToken: all[0].resumeToken });
    expect(all[0].got('roomAssigned')).toHaveLength(2);
  });

  describe('player-made rooms', () => {
    async function room(mode = 'ffa') {
      const { token } = await w.accounts.signup('Hosty', 'long enough password');
      const host = w.connect(token);
      const guest = w.connect();
      const made = (await w.lobby.create(w.real(host), { visibility: 'public', mode })) as { room: { roomId: string } };
      await w.lobby.join(w.real(guest), { roomId: made.room.roomId, username: 'Guesty' });
      expect(await w.lobby.start(w.real(host))).toEqual({ ok: true });
      return { host, guest, roomId: made.room.roomId };
    }

    it('have no bots and no end', async () => {
      const { host, guest, roomId } = await room();
      for (let i = 0; i < 60; i++) {
        await pass(MINUTE);
        for (const s of [host, guest]) look(s, roomId, i);
      }
      expect(w.rooms.getMeta(roomId)).not.toBeNull();
      expect(w.players.countPlayers(roomId)).toBe(2);
    });

    it('take out whoever does nothing for 3 minutes', async () => {
      const { host, guest, roomId } = await room();
      const { position } = w.playerOf(guest.playerId)!;
      const still = position.clone();
      for (let s = 0; s < IDLE_KICK_MS / 1000 + 2; s += 10) {
        look(host, roomId, s);
        // Their client goes on saying where they stand.
        if (guest.data.playerId) look(guest, roomId, 0, still);
        await pass(10_000);
      }
      expect(guest.last('removed')).toEqual({ message: expect.stringContaining('3 minutes') });
      expect(w.playerOf(guest.playerId)).toBeNull();
      expect(w.playerOf(host.playerId)).not.toBeNull();
    });

    const look = (socket: FakeSocket, roomId: string, turn: number, at = w.playerOf(socket.playerId)!.position) =>
      w.gateway.handleUpdatePositionAndCamera(w.real(socket), {
        roomId, position: at, velocity: new Vector3(), cameraDirection: new Vector3(Math.sin(turn), 0, Math.cos(turn)),
      } as never);
  });
});
