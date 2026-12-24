import { Logger } from '@nestjs/common';

import { arena, type Arena } from './arena.testing';

Logger.overrideLogger(false);

const SECOND = 1000;

describe('going away and coming back', () => {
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

  /** A guest with something to lose, and someone else watching. */
  async function playing() {
    const guest = await w.enter();
    const other = await w.enter();
    const roomId = guest.last('roomAssigned').roomId as string;
    expect(other.last('roomAssigned').roomId).toBe(roomId);
    const id = guest.playerId;
    const player = w.playerOf(id)!;
    Object.assign(player, { score: 300, health: 60 });
    (w.combat as any).streaks.set(id, 3);
    w.mana.spend(roomId, id, 40, w.server as never);
    return { guest, other, roomId, id, player, token: guest.resumeToken! };
  }

  it.each([5, 19])('after %i s: same place, same life', async (seconds) => {
    const { guest, other, roomId, id, player, token } = await playing();
    const at = player.position.clone();
    w.drop(guest);
    await pass(seconds * SECOND);
    expect(w.players.getAllPlayersFromRoom(roomId)[id]).toBe(player); // still standing there
    other.log = [];

    const back = w.connect();
    expect(w.resume(back, roomId, token)).toMatchObject({ status: 'in' });
    expect(back.playerId).toBe(id);
    expect(back.last('visitResumed')).toMatchObject({ position: at, health: 60, mana: 60, isDead: false });
    expect(player).toMatchObject({ score: 300, life: 1 });
    expect(w.combat.levelOf(id)).toBe(2);
    expect(other.got('playerJoined')).toEqual([]); // to the others nothing happened

    // The timers of the drop must not take them out later.
    await pass(120 * SECOND);
    expect(w.players.getAllPlayersFromRoom(roomId)[id]).toBe(player);
    expect(other.got('playerLeft')).toEqual([]);
  });

  it.each([21, 59])('after %i s: the body is gone, the life goes on far away', async (seconds) => {
    const { guest, other, roomId, id, player, token } = await playing();
    const at = player.position.clone();
    w.drop(guest);
    await pass(seconds * SECOND);
    expect(w.players.getAllPlayersFromRoom(roomId)[id]).toBeUndefined();
    expect(other.last('playerLeft')).toEqual({ id });
    expect(w.players.countPlayers(roomId)).toBeGreaterThanOrEqual(2); // the seat is kept

    const back = w.connect();
    expect(w.resume(back, roomId, token)).toMatchObject({ status: 'in' });
    expect(w.playerOf(id)).toBe(player);
    expect(back.last('visitResumed')).toMatchObject({ health: 60, mana: 60, isDead: false });
    expect(back.last('roomSnapshot').roomPlayers[id]).toMatchObject({ score: 300, health: 60 });
    expect(back.got('playerLevel')).toContainEqual(expect.objectContaining({ id, level: 2 }));
    expect(player.position.equals(at)).toBe(false);
    for (const [otherId, p] of Object.entries(w.players.getAllPlayersFromRoom(roomId))) {
      if (otherId !== id) expect(p.position.distanceTo(player.position)).toBeGreaterThan(30);
    }
    expect(other.last('playerJoined')).toMatchObject({ id, score: 300, health: 60 });
    await pass(120 * SECOND);
    expect(w.playerOf(id)).toBe(player);
  });

  it('after 61 s: the visit is over, and Find Match starts a new one', async () => {
    const { guest, other, roomId, id, token } = await playing();
    w.drop(guest);
    await pass(61 * SECOND);
    expect(w.playerOf(id)).toBeNull();
    expect(other.last('roomNotice')).toMatchObject({ joined: false });

    const back = w.connect();
    expect(w.resume(back, roomId, token)).toMatchObject({ status: 'over' });
    await w.findMatch(back, { resumeToken: token });
    expect(back.playerId).not.toBe(id);
    expect(w.playerOf(back.playerId)!.score ?? 0).toBe(0);
  });

  it('stands still, unshielded, without healing or mana while away', async () => {
    const { guest, other, roomId, id, player, token } = await playing();
    w.combat.setShield(roomId, id, true, w.server as never);
    player.lastHitAt = Date.now() - 5 * SECOND; // heals in under 2 s, at level 2
    w.drop(guest);
    expect(other.last('shieldChanged')).toEqual({ id, up: false });
    await pass(15 * SECOND);
    expect(player.health).toBe(60);
    expect(w.mana.manaOf(id)).toBe(60);
    w.resume(w.connect(), roomId, token);
    await pass(500);
    expect(player.health).toBe(60); // the wait goes on from where it was
    await pass(2 * SECOND);
    expect(player.health).toBeGreaterThan(60);
    expect(w.mana.manaOf(id)).toBeGreaterThan(60);
  });

  it('can be killed in the first 20 s, and returns to the death screen', async () => {
    const { guest, other, roomId, id, player, token } = await playing();
    w.drop(guest);
    await pass(10 * SECOND);
    w.kill({ id: other.playerId, username: 'Other' }, id);
    expect(player).toMatchObject({ isDead: true, deaths: 1 });
    await pass(2 * SECOND);
    const back = w.connect();
    w.resume(back, roomId, token);
    expect(back.last('visitResumed')).toMatchObject({ isDead: true, respawnMs: 3000, killerName: 'Other' });
    await pass(3 * SECOND);
    expect(player).toMatchObject({ isDead: false, health: 100, life: 2 });
    expect(back.got('playerRespawned').filter((r) => r.id === id)).toHaveLength(1);
  });

  it.each([10, 30])('killed while away and back %i s later: a new life at once', async (seconds) => {
    const { guest, other, roomId, id, player, token } = await playing();
    w.drop(guest);
    w.kill({ id: other.playerId, username: 'Other' }, id);
    await pass(seconds * SECOND);
    expect(player.isDead).toBe(true); // the respawn waits for them
    const back = w.connect();
    w.resume(back, roomId, token);
    await pass(1);
    expect(player).toMatchObject({ isDead: false, life: 2 });
    expect(w.players.getAllPlayersFromRoom(roomId)[id]).toBe(player);
  });

  it('dropping while dead', async () => {
    const { guest, other, roomId, id, player, token } = await playing();
    w.kill({ id: other.playerId, username: 'Other' }, id);
    await pass(2 * SECOND);
    w.drop(guest);
    await pass(30 * SECOND);
    expect(player).toMatchObject({ isDead: true, life: 1 });
    w.resume(w.connect(), roomId, token);
    await pass(1);
    expect(player).toMatchObject({ isDead: false, life: 2 });
    await pass(10 * SECOND);
    expect(player.life).toBe(2);
  });

  it('a new tab takes over before the server notices the drop, as a guest', async () => {
    const { guest, roomId, id, token } = await playing();
    const tab = w.connect();
    expect(w.resume(tab, roomId, token)).toMatchObject({ status: 'in' });
    expect(guest.got('replaced')).toHaveLength(1);

    // The old tab can't play any more, and its late disconnect changes nothing.
    const before = w.playerOf(id)!.position;
    w.gateway.handleUpdatePositionAndCamera(w.real(guest), {
      roomId, position: { x: 1, y: 2, z: 3 }, velocity: { x: 0, y: 0, z: 0 }, cameraDirection: { x: 0, y: 0, z: 1 },
    });
    expect(w.playerOf(id)!.position).toBe(before);
    w.drop(guest);
    await pass(70 * SECOND);
    expect(w.playerOf(id)).not.toBeNull();
    expect(tab.got('replaced')).toEqual([]);
  });

  it('two tabs on one account: entering takes over, merely connecting does not', async () => {
    const { token } = await signup('Merlin');
    const first = await w.enter(token);
    const id = first.playerId;
    const lobby = w.connect(token);
    expect(w.gateway.handleCurrent(w.real(lobby), {}).visit).toMatchObject({ mode: 'ffa' });
    expect(first.got('replaced')).toEqual([]);

    await w.findMatch(lobby);
    expect(first.got('replaced')).toHaveLength(1);
    expect(lobby.playerId).toBe(id);
    expect(lobby.last('roomAssigned').resumeToken).toBeUndefined(); // accounts have their login
    const real = Object.values(w.players.getEveryoneInRoom(lobby.last('roomAssigned').roomId)).filter((p) => !p.isBot);
    expect(real).toHaveLength(1);
  });
  const signup = async (name: string) => {
    jest.useRealTimers(); // hashing the password is real work
    const result = await w.accounts.signup(name, 'test-password');
    jest.useFakeTimers();
    return result;
  };

  it('a playerId, a wrong token or another account opens nothing', async () => {
    const { guest, roomId, id } = await playing();
    w.drop(guest);
    const { token } = await signup('Mordred');
    for (const [socket, proof] of [[w.connect(), id], [w.connect(), 'nonsense'], [w.connect(), undefined], [w.connect(token), undefined]] as const) {
      expect(w.resume(socket, roomId, proof)).toMatchObject({ status: 'over' });
    }
  });

  it('never sends the resume token to anyone else', async () => {
    const { guest, other, token } = await playing();
    expect(token.length).toBeGreaterThan(40);
    w.drop(guest);
    expect(JSON.stringify(other.log)).not.toContain(token);
  });

  it('the only real player dropping keeps the arena until their visit ends', async () => {
    const guest = await w.enter();
    const { roomId } = guest.last('roomAssigned');
    w.drop(guest);
    await pass(59 * SECOND);
    expect(w.rooms.getMeta(roomId)).not.toBeNull();
    const back = w.connect();
    expect(w.resume(back, roomId, guest.resumeToken)).toMatchObject({ status: 'in' });
    w.drop(back);
    await pass(61 * SECOND);
    expect(w.rooms.getAllRooms()).toEqual([]);
  });

  it('the crown passes on with the body, and comes back with the player', async () => {
    const { guest, other, roomId, id, player, token } = await playing();
    player.lifeKills = 1;
    Object.assign(w.playerOf(other.playerId)!, { lifeKills: 1, score: 100 });
    w.combat.updateKing(roomId, w.server as never);
    expect(w.combat.kingOf(roomId)).toEqual({ id });
    w.drop(guest);
    await pass(19 * SECOND);
    expect(w.combat.kingOf(roomId)).toEqual({ id });
    await pass(2 * SECOND);
    expect(w.combat.kingOf(roomId)).toEqual({ id: other.playerId });
    w.resume(w.connect(), roomId, token);
    expect(w.combat.kingOf(roomId)).toEqual({ id });
  });

  it('poison goes on while the body stands and stops with it', async () => {
    const { guest, roomId, id, player } = await playing();
    w.drop(guest);
    const poisoned = (w.potions as any).poisoned as Map<string, unknown>;
    poisoned.set(id, { by: { id: 'x' }, roomId, until: Date.now() + 100 * SECOND, nextAt: Infinity });
    await pass(19 * SECOND);
    expect(poisoned.has(id)).toBe(true);
    await pass(2 * SECOND);
    expect(poisoned.has(id)).toBe(false);
    expect(player.bodyGone).toBe(true);
  });

  it('Leave ends the visit at once, but in a fight the body stays 5 s and can be killed', async () => {
    const { guest, other, roomId, id, player, token } = await playing();
    player.lastFoughtAt = Date.now() - SECOND;
    w.lobby.leave(w.real(guest));
    await pass(4 * SECOND);
    expect(w.players.getAllPlayersFromRoom(roomId)[id]).toBe(player);
    expect(w.resume(w.connect(), roomId, token)).toMatchObject({ status: 'over' }); // no way back
    w.kill({ id: other.playerId, username: 'Other' }, id);
    expect(w.playerOf(other.playerId)!.kills).toBe(1);
    await pass(2 * SECOND);
    expect(w.playerOf(id)).toBeNull();

    w.playerOf(other.playerId)!.lastFoughtAt = undefined;
    w.lobby.leave(w.real(other));
    await pass(0);
    expect(w.playerOf(other.playerId)).toBeNull();
  });

  it('a room removed while someone is away takes its timers with it', async () => {
    const { guest, other, roomId } = await playing();
    w.drop(guest);
    w.drop(other);
    w.rooms.removeRoom(roomId);
    const again = await w.enter();
    await pass(120 * SECOND);
    expect(w.playerOf(again.playerId)).not.toBeNull();
  });
});
