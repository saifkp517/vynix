import { Logger } from '@nestjs/common';

import { LivesService } from '../../accounts/lives.service';
import { arena, type Arena } from './arena.testing';

Logger.overrideLogger(false);

const SECOND = 1000;

describe('lives and visits', () => {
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
  const rows = (table: 'visits' | 'lives') =>
    w.accounts.store.prepare(`SELECT * FROM ${table} ORDER BY started_at, id`).all() as Record<string, any>[];

  async function two() {
    const [a, b] = [await w.enter(), await w.enter()];
    return { a, b, pa: w.playerOf(a.playerId)!, pb: w.playerOf(b.playerId)!, roomId: a.last('roomAssigned').roomId as string };
  }
  const by = (p: { playerId: string; username: string; life: number }) => ({ id: p.playerId, username: p.username, life: p.life });

  it('an account is rated by its lives, when it joins and as each ends; a guest never is', async () => {
    const { pa, pb } = await two();
    const { token } = await w.accounts.signup('Veteran', 'test-password');
    const c = await w.enter(token);
    const pc = w.playerOf(c.playerId)!;
    expect(pc.level).toBe(0);
    pc.lifeKills = 10; // over the 5 lives a new account counts for: 2 each
    w.kill(by(pa), pc.playerId);
    expect(pc.level).toBe(1);
    pa.lifeKills = 80;
    w.kill(by(pb), pa.playerId);
    expect(pa.level).toBeUndefined();
    // Nobody else is told: a newcomer gets everyone's record, without it.
    const late = await w.enter();
    const sent = late.last('roomSnapshot').roomPlayers[pc.playerId];
    expect(sent).toMatchObject({ username: 'Veteran' });
    expect(sent.level).toBeUndefined();
  });

  it('a death ends the run and keeps the totals', async () => {
    const { a, b, pa, pb, roomId } = await two();
    w.kill(by(pa), pb.playerId);
    expect(pa).toMatchObject({ kills: 1, lifeKills: 1 });
    const score = pa.score!;
    expect(score).toBeGreaterThan(0);
    expect(w.combat.kingOf(roomId)).toEqual({ id: pa.playerId });
    await pass(6 * SECOND);

    w.kill(by(pb), pa.playerId);
    expect(pa).toMatchObject({ score: 0, lifeKills: 0, kills: 1, deaths: 1, bestLife: score });
    expect(w.combat.levelOf(pa.playerId)).toBe(1);
    expect(w.combat.kingOf(roomId)).toEqual({ id: pb.playerId }); // follows current lives
    // The first on today's board, if they had an account.
    expect(a.last('youDied')).toEqual({ score, best: score, wouldPlace: 1 });
    expect(b.last('scored').points).toBeGreaterThan(0);

    await pass(6 * SECOND);
    w.kill(by(pb), pa.playerId); // a life with nothing in it
    expect(a.last('youDied')).toEqual({ score: 0, best: score });

    const lives = rows('lives').filter((l) => l.visit_id === pa.playerId);
    expect(lives).toMatchObject([
      { score, kills: 1, how_ended: 'player', mode: 'ffa', custom: 0 },
      { score: 0, kills: 0, how_ended: 'player' },
    ]);
    expect(lives[1].started_at - lives[0].ended_at).toBe(5 * SECOND);
  });

  it('calls out the best life an account ever had, in public arenas only', async () => {
    const { token } = await w.accounts.signup('Merlin', 'test-password');
    const a = await w.enter(token);
    const b = await w.enter();
    const pa = w.playerOf(a.playerId)!;
    const dieWith = async (score: number) => {
      pa.score = score;
      w.kill(by(w.playerOf(b.playerId)!), pa.playerId);
      await pass(6 * SECOND);
      return a.last('youDied');
    };
    expect(await dieWith(100)).toEqual({ score: 100, best: 100, record: true });
    expect(await dieWith(100)).toEqual({ score: 100, best: 100, record: false });
    expect(await dieWith(120)).toMatchObject({ record: true });
    expect(await dieWith(0)).toEqual({ score: 0, best: 120 });
    Object.assign(w.rooms.getMeta(pa.room)!, { kind: 'custom' });
    expect(await dieWith(500)).toEqual({ score: 500, best: 500 });
    expect(w.lives.allTimeBest(1)).toBe(120);
  });

  it('a kill by an attack from an earlier life counts for the visit only', async () => {
    const { a, b, pa, pb } = await two();
    const caster = by(pa); // as captured when the fireball was thrown
    w.kill(by(pb), pa.playerId);
    a.log = [];
    await pass(1 * SECOND);
    pb.score = 0;
    w.kill(caster, pb.playerId); // while dead
    expect(pa).toMatchObject({ kills: 1, score: 0, lifeKills: 0, isDead: true });
    await pass(6 * SECOND);
    expect(pa).toMatchObject({ isDead: false, life: 2 });
    w.kill(caster, pb.playerId); // and in the next life
    expect(pa).toMatchObject({ kills: 2, score: 0, lifeKills: 0 });
    expect(w.combat.levelOf(pa.playerId)).toBe(1);
    expect(a.got('scored')).toEqual([]);
    expect(b.last('playerDead')).toMatchObject({ killerId: pa.playerId, killerScore: 0 });
  });

  it('a real fireball that outlives its caster scores nothing for the next life', async () => {
    const { pa, pb, roomId } = await two();
    // Both high above everything, facing each other; the fireball is on its way as its caster dies.
    pa.position = pa.position.clone().set(0, 200, 0);
    pb.position = pb.position.clone().set(0, 200, -60);
    pb.health = 1;
    pb.spawnShield = undefined;
    w.fireballs.castFireball(
      { id: pa.playerId, username: pa.username },
      { roomId, origin: { x: 0, y: 198.5, z: 0 }, direction: { x: 0, y: 0, z: -1 } }, w.server as never,
    );
    pa.health = 1;
    w.kill({ id: 'bot_x', username: 'x' }, pa.playerId);
    await pass(3 * SECOND);
    expect(pb.isDead).toBe(true);
    expect(pa).toMatchObject({ kills: 1, score: 0, lifeKills: 0 });
  });

  it('an assist from an earlier life earns no points either', async () => {
    const { pa, pb } = await two();
    (w.combat as any).noteHit(pb.playerId, by(pa));
    w.kill({ id: 'bot_x', username: 'x' }, pa.playerId);
    await pass(5 * SECOND);
    expect(pa.life).toBe(2);
    w.kill({ id: 'bot_x', username: 'x' }, pb.playerId);
    expect(pa).toMatchObject({ assists: 1, score: 0 });
  });

  it('saves how a life and a visit ended', async () => {
    const { a, b, pa, pb } = await two();
    pa.score = 250;
    w.lobby.leave(w.real(a));
    await pass(0);
    w.drop(b);
    w.kill({ id: 'bot_x', username: 'x', isBot: true } as never, pb.playerId);
    const c = await w.enter();
    w.drop(c);
    await pass(61 * SECOND);
    expect(rows('lives').map((l) => [l.visit_id, l.how_ended]).sort()).toEqual(
      [[pa.playerId, 'left'], [pb.playerId, 'bot'], [c.playerId, 'timed out']].sort(),
    );
    expect(rows('visits')).toHaveLength(3);
    for (const v of rows('visits')) expect(v).toMatchObject({ running: 0, account_id: null });
    expect(rows('visits').find((v) => v.id === pa.playerId)).toMatchObject({ best_life: 250, kills: 0 });
    // Guests' names are nowhere.
    expect(JSON.stringify([rows('visits'), rows('lives')])).not.toContain('Player');
  });

  it('checkpoints every 15 s; what a crash leaves running is closed on the next start', async () => {
    const { pa } = await two();
    pa.score = 100;
    await pass(15 * SECOND);
    const savedAt = Date.now();
    pa.score = 400; // after the last checkpoint: lost
    await pass(10 * SECOND);
    const mine = () => rows('lives').find((l) => l.visit_id === pa.playerId)!;
    expect(mine()).toMatchObject({ score: 100, how_ended: null });
    expect(rows('visits').every((v) => v.running === 1)).toBe(true);

    new LivesService(w.accounts); // the server starts again on the same database
    expect(mine()).toMatchObject({ score: 100, how_ended: 'server stopped', ended_at: savedAt });
    expect(rows('visits').every((v) => v.running === 0)).toBe(true);
  });

  it('saves every current life on a normal shutdown', async () => {
    const { a, pa } = await two();
    pa.score = 400;
    w.gateway.beforeApplicationShutdown();
    expect(rows('lives')).toHaveLength(2);
    expect(rows('lives').find((l) => l.visit_id === pa.playerId)).toMatchObject({ score: 400, how_ended: 'server stopped' });
    expect(a.got('serverRestarting')).toHaveLength(1);
    // The connections closing afterwards change nothing.
    w.drop(a);
    await pass(61 * SECOND);
    expect(rows('lives').find((l) => l.visit_id === pa.playerId)).toMatchObject({ score: 400, how_ended: 'server stopped' });
  });

  it('deletes guests’ rows after 90 days and keeps accounts’', async () => {
    jest.useRealTimers();
    const { account } = await w.accounts.signup('Merlin', 'test-password');
    const visit = { arena: 'a', startedAt: 1, kills: 0, deaths: 0, assists: 0, bestLife: 0, ended: true };
    const old = Date.now() - 91 * 24 * 60 * 60 * SECOND;
    w.lives.save([{ ...visit, id: 'old-guest' }, { ...visit, id: 'member', accountId: account.id }], [], old);
    w.lives.save([{ ...visit, id: 'new-guest' }], []);
    new LivesService(w.accounts);
    expect(rows('visits').map((v) => v.id).sort()).toEqual(['member', 'new-guest']);
  });
});
