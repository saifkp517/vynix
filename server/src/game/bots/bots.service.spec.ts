import { Vector3 } from 'three';

// The service's collaborators are replaced by plain mocks below; stub their
// modules so none of them is loaded.
const stub = (name: string) => ({ [name]: class {} });
jest.mock('../players/players.service', () => stub('PlayersService'));
jest.mock('../movement/movement.service', () => stub('MovementService'));
jest.mock('../physics/physics.service', () => stub('PhysicsService'));
jest.mock('../combat/combat.service', () => stub('CombatService'));
jest.mock('../combat/fireball.service', () => stub('FireballService'));
jest.mock('../combat/potions.service', () => stub('PotionsService'));
jest.mock('../combat/mana.service', () => stub('ManaService'));
jest.mock('../combat/stomp.service', () => stub('StompService'));
jest.mock('uuid', () => ({ v4: () => 'test-id' }));
jest.mock('../terrain/terrain.service', () => stub('TerrainService'));
jest.mock('../rooms/rooms.service', () => stub('RoomsService'));

import { kingHunters } from './bots.constants';
import { DIFFICULTIES } from './bots.difficulty';
import { BotsService } from './bots.service';
import { type Player, PLAYER_HEIGHT } from '../players/players.types';

const room = 'room1';

function player(id: string, x: number, z: number, look: Vector3, extra: Partial<Player> = {}): Player {
  return {
    playerId: id,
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
  const combat = { setShield: jest.fn(async () => {}), notePlayerMoved: () => {} };
  const manaService = { canSpend: jest.fn((_id: string, amount: number) => mana >= amount), manaOf: jest.fn(() => mana) };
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
    {} as never,
  );
  const state = {
    shieldUntil: 0,
    shieldMinUntil: 0,
    nextShieldAt: 0,
    difficulty: DIFFICULTIES[3],
  };
  return { svc: svc as any, combat, state, physics };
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

// ── Low-health recovery ──────────────────────────────────────────────────────
// A tiny world on flat ground: the mocks keep each player's position, look
// direction and shield in `world`, so a bot can be ticked and watched.

function world(entities: Player[]) {
  const all = new Map(entities.map((p) => [p.playerId, p]));
  const combat = {
    takeKnockback: () => null,
    notePlayerMoved: () => {},
    setShield: jest.fn((_room: string, id: string, up: boolean) => {
      all.get(id)!.shieldUp = up;
    }),
  };
  const movement = {
    move: jest.fn((_s: unknown, _r: string, mover: { id: string }, position: Vector3, velocity: Vector3, look: Vector3) => {
      const p = all.get(mover.id)!;
      p.position = position;
      p.velocity = velocity;
      p.cameraDirection = look;
    }),
  };
  const fireballs = { castFireball: jest.fn(async () => {}) };
  const physics = {
    isPathOccluded: jest.fn(() => false),
    resolveGroundObstacles: (p: Vector3) => p,
    getVelocityEstimate: () => null,
  };
  const potions = { nearestSpot: () => null, speedMultiplier: () => 1 };
  const bar = { mana: 100 };
  const mana = { canSpend: (_id: string, amount: number) => bar.mana >= amount, manaOf: () => bar.mana };
  const stomps = { startSlam: jest.fn(), stomp: jest.fn(async () => true) };
  const terrain = { getHeight: () => 0 };
  const svc = new BotsService(
    {} as never, movement as never, physics as never, combat as never, fireballs as never,
    terrain as never, potions as never, {} as never, mana as never, stomps as never,
  ) as any;
  // Flat, open ground: every step is walkable.
  svc.walkOnTerrain = (from: Vector3, delta: Vector3) => ({
    position: from.clone().add(new Vector3(delta.x, 0, delta.z)),
    moved: Math.hypot(delta.x, delta.z),
  });

  const baseState = (extra: Record<string, unknown> = {}) => ({
    fsmState: 'ROAMING',
    moveSpeed: 4,
    engagementRadius: 100,
    holdDistance: 15,
    reactionDelayMs: 0,
    fireCooldownMs: 0,
    aimErrorMaxRad: 0,
    roamOffset: new Vector3(),
    nextThinkAt: 0,
    lastFiredAt: 0,
    lastSlamAt: 0,
    slamCooldownMs: 2000,
    slam: null,
    roomId: room,
    heightKeenness: 0,
    slamAimError: 0,
    slamHangTicks: 1,
    slamMiss: { x: 0, z: 0 },
    perch: null,
    nextPerchAt: 0,
    vy: 0,
    targetAcquiredAt: 0,
    velocity: new Vector3(),
    knockback: new Vector3(),
    fightingBack: false,
    calmHeading: 0,
    nextCalmTurnAt: 0,
    detourDir: null,
    detourUntil: 0,
    strafeSide: 1,
    difficulty: DIFFICULTIES[3],
    rolls: { reaction: 0, fire: 0, slam: 0, shield: 0 },
    nextStrafeTurnAt: Infinity,
    shieldUntil: 0,
    shieldMinUntil: 0,
    nextShieldAt: 0,
    ...extra,
  });
  const states = new Map<string, any>();
  svc.botStates = states;

  const tick = async (id: string, king: { id: string; hunters: number } | null = null) => {
    const entries = [...all.entries()] as [string, Player][];
    await svc.tickBot(room, id, all.get(id)!, entries, new Vector3(), server, king);
  };
  const dist = (a: string, b: string) => all.get(a)!.position.distanceTo(all.get(b)!.position);
  return { svc, all, states, baseState, tick, dist, bar, combat, fireballs, movement, stomps };
}

const at = (id: string, x: number, z: number, extra: Partial<Player> = {}, look = new Vector3(0, 0, 1)) =>
  player(id, x, z, look, extra);

describe('bot recovery', () => {
  it('enters at 50 and not above, and does not flicker around the fight line', async () => {
    const w = world([at('bot', 0, 0), at('far', 400, 400)]);
    w.states.set('bot', w.baseState());
    const bot = w.all.get('bot')!;
    const step = async (health: number) => {
      bot.health = health;
      await w.tick('bot');
      const s = w.states.get('bot');
      return [s.fsmState, s.fightingBack];
    };
    expect(await step(51)).toEqual(['ROAMING', false]);
    expect(await step(50)).toEqual(['RECOVERING', false]);
    // Regen creeping over the line is not yet enough to turn and fight...
    expect(await step(51)).toEqual(['RECOVERING', false]);
    expect(await step(54)).toEqual(['RECOVERING', false]);
    // ...5 points over it is, and then it keeps fighting while above 50.
    expect(await step(55)).toEqual(['RECOVERING', true]);
    expect(await step(51)).toEqual(['RECOVERING', true]);
    expect(await step(50)).toEqual(['RECOVERING', false]);
    expect(await step(79)).toEqual(['RECOVERING', true]);
    expect(await step(80)).toEqual(['ROAMING', false]);
    expect(await step(79)).toEqual(['ROAMING', false]);
  });

  it('does not depend on the difficulty: every bot retreats at 50', async () => {
    const w = world([at('bot', 0, 0), at('e', 400, 400)]);
    w.states.set('bot', w.baseState());
    expect(Object.keys(w.states.get('bot'))).not.toContain('lowHealthThreshold');
    w.all.get('bot')!.health = 50;
    await w.tick('bot');
    expect(w.states.get('bot').fsmState).toBe('RECOVERING');
  });

  it('with an enemy close: shield up facing it, backing away', async () => {
    const w = world([at('bot', 0, 0, { health: 30 }), at('enemy', 0, 25, {}, new Vector3(0, 0, -1))]);
    // A bot's real speed: its shield halves it, as it does a player's.
    w.states.set('bot', w.baseState({ moveSpeed: 6 }));
    const before = w.dist('bot', 'enemy');
    for (let i = 0; i < 4; i++) await w.tick('bot');
    const bot = w.all.get('bot')!;
    expect(bot.shieldUp).toBe(true);
    expect(w.combat.setShield).toHaveBeenCalledWith(room, 'bot', true, server);
    // Facing the enemy (along +z) while its position moved the other way.
    expect(bot.cameraDirection.z).toBeGreaterThan(0.99);
    expect(bot.position.z).toBeLessThan(-10);
    expect(w.dist('bot', 'enemy')).toBeGreaterThan(before + 10);
    expect(w.fireballs.castFireball).not.toHaveBeenCalled();
  });

  it('turns the shield to whoever is closest as that changes', async () => {
    const w = world([
      at('bot', 0, 0, { health: 30 }),
      at('a', 0, 25), // ahead
      at('b', 38, 0), // to the side, farther
    ]);
    w.states.set('bot', w.baseState({ moveSpeed: 0.01 }));
    await w.tick('bot');
    expect(w.all.get('bot')!.cameraDirection.z).toBeGreaterThan(0.95);
    // b closes in, a steps back: now b is the closest.
    w.all.get('b')!.position.set(20, 2, 0);
    w.all.get('a')!.position.set(0, 2, 36);
    await w.tick('bot');
    expect(w.all.get('bot')!.cameraDirection.x).toBeGreaterThan(0.95);
    expect(w.all.get('bot')!.shieldUp).toBe(true);
  });

  it('drops the shield once nobody is close any more, and never stands still', async () => {
    const w = world([at('bot', 0, 0, { health: 30 }), at('enemy', 0, 20)]);
    w.states.set('bot', w.baseState());
    const bot = w.all.get('bot')!;
    await w.tick('bot');
    expect(bot.shieldUp).toBe(true);
    // The enemy goes away (kept off the map's centre so it never gets near again).
    w.all.get('enemy')!.position.set(300, 2, 300);
    w.states.get('bot').shieldMinUntil = 0;
    let still = 0;
    for (let i = 0; i < 40; i++) {
      const was = bot.position.clone();
      await w.tick('bot');
      if (bot.position.distanceTo(was) < 0.5) still++;
    }
    expect(bot.shieldUp).toBe(false);
    expect(still).toBe(0);
  });

  it('keeps the shield up between the danger radius and the safe distance', async () => {
    const w = world([at('bot', 0, 0, { health: 30 }), at('enemy', 0, 39)]);
    w.states.set('bot', w.baseState({ moveSpeed: 0.01 }));
    await w.tick('bot');
    expect(w.all.get('bot')!.shieldUp).toBe(true);
    w.all.get('enemy')!.position.set(0, 2, 47); // past 40, inside 50
    w.states.get('bot').shieldMinUntil = 0;
    await w.tick('bot');
    expect(w.all.get('bot')!.shieldUp).toBe(true);
    w.all.get('enemy')!.position.set(0, 2, 52);
    await w.tick('bot');
    expect(w.all.get('bot')!.shieldUp).toBe(false);
  });

  it('runs from the nearest enemy, weighing the others, and not only from one captured direction', async () => {
    // One close enemy to the east and a far one to the north: runs west-ish, then re-aims as they move.
    const w = world([at('bot', 0, 0, { health: 30 }), at('near', 45, 0), at('far', 0, 120)]);
    w.states.set('bot', w.baseState());
    await w.tick('bot');
    const bot = w.all.get('bot')!;
    expect(bot.position.x).toBeLessThan(-1);
    expect(bot.position.z).toBeLessThan(0.5);
    // The enemy swings round to the south-west: the next steps bend away from it.
    w.all.get('near')!.position.set(-30, 2, -30);
    for (let i = 0; i < 6; i++) await w.tick('bot');
    expect(bot.position.x).toBeGreaterThan(-20);
    expect(bot.position.z).toBeGreaterThan(-5);
  });

  it('stays on the map when backing toward the mountain wall', async () => {
    const w = world([at('bot', 470, 0, { health: 30 }), at('enemy', 440, 0)]);
    w.states.set('bot', w.baseState());
    const bot = w.all.get('bot')!;
    for (let i = 0; i < 60; i++) {
      await w.tick('bot');
      expect(Math.abs(bot.position.x)).toBeLessThan(485);
    }
    // It slid along the wall instead of walking into the enemy.
    expect(w.dist('bot', 'enemy')).toBeGreaterThan(30);
  });

  it('above 50 and approached, it fights back instead of retreating', async () => {
    const w = world([at('bot', 0, 0, { health: 62 }), at('enemy', 0, 30, {}, new Vector3(0, 0, 1))]);
    w.states.set('bot', w.baseState({ fsmState: 'RECOVERING', fightingBack: true }));
    await w.tick('bot');
    expect(w.fireballs.castFireball).toHaveBeenCalledTimes(1);
    expect(w.states.get('bot').fsmState).toBe('RECOVERING'); // still healing, not hunting
    expect(w.all.get('bot')!.shieldUp).toBe(false);
    // It holds its ground rather than chasing the enemy it is shooting at.
    expect(w.all.get('bot')!.position.z).toBeCloseTo(0, 5);
  });

  it('above 50 with nobody near, it keeps away from fights and does not hunt', async () => {
    const w = world([at('bot', 0, 0, { health: 62 }), at('enemy', 0, 90)]);
    w.states.set('bot', w.baseState({ fsmState: 'RECOVERING', fightingBack: true }));
    await w.tick('bot');
    expect(w.fireballs.castFireball).not.toHaveBeenCalled();
    expect(w.all.get('bot')!.position.z).toBeLessThan(0);
  });

  it('at or below 50 it never fires, even with someone right in front of it', async () => {
    const w = world([at('bot', 0, 0, { health: 50 }), at('enemy', 0, 12)]);
    w.states.set('bot', w.baseState());
    for (let i = 0; i < 5; i++) await w.tick('bot');
    expect(w.fireballs.castFireball).not.toHaveBeenCalled();
  });

  it('is back to roaming once healed to 80', async () => {
    const w = world([at('bot', 0, 0, { health: 85 }), at('enemy', 300, 300)]);
    w.states.set('bot', w.baseState({ fsmState: 'RECOVERING', fightingBack: true }));
    await w.tick('bot');
    expect(w.states.get('bot').fsmState).not.toBe('RECOVERING');
  });

  it('lowers the shield after recovering so the bot can cast again', async () => {
    const w = world([at('bot', 0, 0, { health: 30 }), at('enemy', 0, 20)]);
    w.states.set('bot', w.baseState());
    await w.tick('bot');
    expect(w.all.get('bot')!.shieldUp).toBe(true);
    w.all.get('bot')!.health = 90;
    w.all.get('enemy')!.position.set(0, 2, 200);
    await w.tick('bot');
    expect(w.all.get('bot')!.shieldUp).toBe(false);
  });
});

describe('bots in a fight', () => {
  const duel = (extra: Record<string, unknown> = {}) => {
    const w = world([at('bot', 0, 0), at('e', 0, 15)]);
    w.bar.mana = 14; // too little to slam
    w.states.set('bot', w.baseState({ holdDistance: 20, ...extra }));
    return w;
  };

  it('never stand still: they circle the target while shooting at it', async () => {
    const w = duel({ nextStrafeTurnAt: 0 });
    const bot = w.all.get('bot')!;
    for (let i = 0; i < 40; i++) {
      const was = bot.position.clone();
      await w.tick('bot');
      expect(bot.position.distanceTo(was)).toBeGreaterThan(1.9); // 4, or 2 behind its shield
      expect(w.dist('bot', 'e')).toBeLessThan(30);
    }
    expect(w.fireballs.castFireball).toHaveBeenCalled();
  });

  it('turn round at a ledge instead of strafing off it', async () => {
    const w = duel();
    // Strafing with side 1 goes toward +x here; the ground ends at x = 2.
    w.svc.terrainService.getHeight = (x: number) => (x > 2 ? -30 : 0);
    await w.tick('bot');
    expect(w.all.get('bot')!.position.x).toBeCloseTo(-4, 5);
  });

  it('move at half speed behind a shield, as players do', () => {
    const w = duel();
    const bot = { ...w.all.get('bot')!, shieldUp: true };
    const next = w.svc.moveOnTerrain(bot, w.states.get('bot'), new Vector3(1, 0, 0), 6, 0);
    expect(next.x).toBeCloseTo(3, 5);
  });
});

describe('bots at rookie level', () => {
  it('stand still, never slam or shield, and shoot at where the target is', async () => {
    const w = world([at('bot', 0, 0), at('e', 0, 12, {}, new Vector3(0, 0, -1))]);
    w.svc.physicsService.getVelocityEstimate = () => new Vector3(24, 0, 0);
    w.states.set('bot', w.baseState({ ...w.svc.skillAt(DIFFICULTIES[0], { reaction: 0, fire: 0, slam: 0, shield: 0 }), aimErrorMaxRad: 0, reactionDelayMs: 0 }));
    for (let i = 0; i < 20; i++) await w.tick('bot');
    expect(w.states.get('bot').slam).toBeNull();
    expect(w.combat.setShield).not.toHaveBeenCalled();
    expect(w.all.get('bot')!.position.x).toBeCloseTo(0, 5);
    expect(w.fireballs.castFireball).toHaveBeenCalledTimes(1); // the next is seconds away
    expect((w.fireballs.castFireball.mock.calls as any)[0][1].direction.x).toBeCloseTo(0, 5);
  });
});

describe('hunting the king', () => {
  const setup = () => {
    const ids = ['b1', 'b2', 'b3', 'b4'];
    const w = world([at('king', 0, 80), at('near', 0, 20), ...ids.map((id, i) => at(id, i * 3, 0))]);
    for (const id of ids) w.states.set(id, w.baseState({ engagementRadius: 30 }));
    const hunt = async (king: { id: string; hunters: number } | null) => {
      for (const id of ids) await w.tick(id, king);
      return ids.filter((id) => w.svc.botTargets.get(id) === 'king');
    };
    return { ...w, hunt };
  };

  it('takes more bots the longer his streak', () => {
    expect([0, 1, 2, 3, 4, 80].map(kingHunters)).toEqual([1, 1, 2, 2, 3, 3]);
  });

  it('on a streak he comes before nearer targets, up to his number of hunters', async () => {
    expect(await setup().hunt({ id: 'king', hunters: 3 })).toEqual(['b1', 'b2', 'b3']);
    expect(await setup().hunt({ id: 'king', hunters: 2 })).toEqual(['b1', 'b2']);
  });

  it('without one he is like anyone else', async () => {
    expect(await setup().hunt({ id: 'king', hunters: 1 })).toEqual([]);
    expect(await setup().hunt(null)).toEqual([]);
  });

  it('idle bots go looking for him when he is out of sight', async () => {
    const w = world([at('bot', 0, 0), at('king', 300, 0)]);
    w.states.set('bot', w.baseState());
    await w.tick('bot', { id: 'king', hunters: 2 });
    expect(w.all.get('bot')!.position.x).toBeCloseTo(4, 5);
  });

  it('a bot that is king does not hunt itself', async () => {
    const w = world([at('bot', 50, 0), at('e', 300, 300)]);
    w.states.set('bot', w.baseState());
    await w.tick('bot', { id: 'bot', hunters: 3 });
    expect(w.svc.botTargets.get('bot')).toBeUndefined();
    expect(w.all.get('bot')!.position.x).toBeLessThan(50); // to the middle of the crowd
  });
});

describe('bot slams', () => {
  const setup = (enemyZ: number, health = 100) => {
    const w = world([at('bot', 0, 0, { health }), at('e', 0, enemyZ)]);
    w.states.set('bot', w.baseState({ holdDistance: 5 }));
    return w;
  };
  const height = (w: ReturnType<typeof setup>) => w.all.get('bot')!.position.y - PLAYER_HEIGHT;
  /** Ticks until the leap under way has landed. */
  const fly = async (w: ReturnType<typeof setup>) => {
    for (let i = 0; i < 20 && w.states.get('bot').slam?.leap.phase !== 'landed'; i++) await w.tick('bot');
  };

  it('throws fireballs on the way in, then leaps at the target, lands and only then stomps', async () => {
    const w = setup(40);
    let ticks = 0;
    while (!w.states.get('bot').slam && ticks++ < 20) await w.tick('bot');
    expect(w.fireballs.castFireball).toHaveBeenCalled();
    expect(w.dist('bot', 'e')).toBeLessThan(18);
    const casts = w.fireballs.castFireball.mock.calls.length;
    expect(height(w)).toBeGreaterThan(3); // off the ground at once
    expect(w.stomps.stomp).not.toHaveBeenCalled();

    const heights = [height(w)];
    for (let i = 0; i < 20 && w.states.get('bot').slam.leap.phase !== 'landed'; i++) {
      await w.tick('bot');
      heights.push(height(w));
    }
    expect(w.stomps.startSlam).toHaveBeenCalledTimes(1);
    expect(Math.max(...heights)).toBeGreaterThan(4);
    expect(heights.at(-1)).toBeCloseTo(0, 5);
    expect(w.dist('bot', 'e')).toBeLessThan(2); // no aim error here: right on top
    expect(w.stomps.stomp).not.toHaveBeenCalled();

    await w.tick('bot');
    expect(w.stomps.stomp).toHaveBeenCalledTimes(1);
    expect(w.fireballs.castFireball).toHaveBeenCalledTimes(casts); // none mid-slam
  });

  it('does not leap at someone out of reach', async () => {
    const w = setup(40);
    await w.tick('bot');
    expect(w.states.get('bot').slam).toBeNull();
    expect(w.dist('bot', 'e')).toBeLessThan(40);
  });

  it('goes back to fireballs up close while the slam recharges', async () => {
    const w = setup(10);
    w.states.get('bot').lastSlamAt = Date.now();
    await w.tick('bot');
    expect(w.states.get('bot').slam).toBeNull();
    expect(w.fireballs.castFireball).toHaveBeenCalledTimes(1);
  });

  it('neither slams nor casts without the mana', async () => {
    const w = setup(10);
    w.bar.mana = 4;
    for (let i = 0; i < 4; i++) await w.tick('bot');
    expect(w.states.get('bot').slam).toBeNull();
    expect(w.fireballs.castFireball).not.toHaveBeenCalled();
  });

  it('casts when it has the mana for that but not for a slam', async () => {
    const w = setup(10);
    w.bar.mana = 14;
    await w.tick('bot');
    expect(w.states.get('bot').slam).toBeNull();
    expect(w.fireballs.castFireball).toHaveBeenCalledTimes(1);
  });

  it('keeps one bot of a room in the air at a time', async () => {
    const w = world([at('bot', 0, 0), at('e', 0, 10), at('bot2', 100, 0), at('e2', 100, 10)]);
    w.states.set('bot', w.baseState({ holdDistance: 5, engagementRadius: 30 }));
    w.states.set('bot2', w.baseState({ holdDistance: 5, engagementRadius: 30 }));
    await w.tick('bot');
    await w.tick('bot2');
    expect(w.states.get('bot').slam).not.toBeNull();
    expect(w.states.get('bot2').slam).toBeNull();
  });

  it('finishes a slam even when hurt, but forgets one it died in', async () => {
    const w = setup(10);
    await w.tick('bot');
    w.all.get('bot')!.health = 20;
    await fly(w);
    await w.tick('bot');
    expect(w.stomps.stomp).toHaveBeenCalledTimes(1);

    const s = w.states.get('bot');
    s.lastSlamAt = 0;
    w.all.get('bot')!.health = 100;
    s.fsmState = 'ROAMING';
    s.nextThinkAt = 0;
    w.svc.roomLastLeapAt.clear();
    await w.tick('bot');
    expect(s.slam).not.toBeNull();
    w.svc.dropFlight('bot'); // what tickRoom does for the dead
    expect(s.slam).toBeNull();
    expect(w.stomps.stomp).toHaveBeenCalledTimes(1);
  });
});
