// The client's tutorial simulation (client/lib/tutorial). It lives here because
// jest does: it is plain TypeScript over shared/, with a clock these tests drive.
import { readFileSync } from 'fs';
import { join } from 'path';

import { buildCover } from '../../../client/lib/tutorial/cover';
import {
  TABLE_LAND_Y,
  ground,
  onTableLand,
  standing,
  standingAtCliff,
  type Point,
} from '../../../client/lib/tutorial/layout';
import { LESSONS } from '../../../client/lib/tutorial/lessons';
import { NEXT_AFTER_MS, TutorialRunner } from '../../../client/lib/tutorial/runner';
import { PLAYER_ID, TutorialSim, type Dummy, type GameEvent } from '../../../client/lib/tutorial/sim';
import { fireballLaunchDirection } from '../../../shared/fireball';
import { climbStep, terrainHeight } from '../../../shared/terrain';

const vegetation = JSON.parse(readFileSync(join(__dirname, '../../../client/public/POS.json'), 'utf-8')) as {
  type: string;
  position: number[];
  scale: number;
}[];
const cover = buildCover(vegetation);

const FRAME_MS = 16;

/** A simulation with a clock, a player to puppet and everything it was told. */
function world() {
  let now = 1_000_000;
  const sim = new TutorialSim({ now: () => now, random: () => 0.5, cover });
  const heard: { event: string; data: any }[] = [];
  const events: GameEvent[] = [];
  for (const event of [
    'fireballSpawned', 'fireballExploded', 'stomped', 'knockback', 'hit', 'hitBlocked', 'playerDead', 'youDied',
    'playerRespawned', 'playerLevel', 'potionTaken', 'playerEffect', 'poisonTick', 'manaChanged', 'healthRegen', 'youHit',
  ]) {
    sim.on(event, (data: never) => heard.push({ event, data }));
  }
  sim.onGame((e) => events.push(e));

  let runner: TutorialRunner | null = null;
  const tick = () => (runner ? runner.tick() : sim.tick());
  const wait = (ms: number) => {
    for (let t = 0; t < ms; t += FRAME_MS) {
      now += FRAME_MS;
      tick();
    }
  };

  /** What TPP sends every frame. */
  const move = (position: Point, facing: Point = sim.player.facing, velocity: Point = { x: 0, y: 0, z: 0 }) => {
    sim.emit('updatePositionAndCamera', { position, velocity, cameraDirection: facing });
  };
  const face = (target: Point) => {
    const d = { x: 0, y: 0, z: 0 };
    fireballLaunchDirection(sim.player.position, target, d);
    move(sim.player.position, d);
  };
  const shoot = (target: Point) => {
    const { x, y, z } = sim.player.position;
    const origin = { x, y: y - 0.5, z };
    const direction = { x: 0, y: 0, z: 0 };
    fireballLaunchDirection(origin, target, direction);
    sim.emit('castFireball', { origin, direction, clientId: `c${now}` });
  };
  const shootAt = (dummy: Dummy) => shoot({ ...dummy.position, y: dummy.position.y - 1.5 });
  /** The ground `aside` units south of a dummy: a near miss. */
  const shootBeside = (dummy: Dummy, aside: number) => {
    const z = dummy.position.z + aside;
    shoot({ x: dummy.position.x, y: terrainHeight(dummy.position.x, z), z });
  };
  /** A slam from `from` that lands at `to`. */
  const slam = (from: Point = sim.player.position, to: Point = from) => {
    move(from);
    sim.emit('slam', {});
    move(to);
    sim.emit('stomp', {});
  };
  const of = <T extends GameEvent['type']>(type: T) => events.filter((e): e is GameEvent & { type: T } => e.type === type);
  const told = (event: string) => heard.filter((h) => h.event === event).map((h) => h.data);

  return {
    sim,
    heard,
    events,
    of,
    told,
    wait,
    move,
    face,
    shoot,
    shootAt,
    shootBeside,
    slam,
    now: () => now,
    run: () => {
      runner = new TutorialRunner(sim, { now: () => now });
      runner.start();
      wait(100);
      return runner;
    },
  };
}

const dummyAt = (east: number, south: number, extra: object = {}) => ({ name: 'Dummy', ...ground(east, south), ...extra });

/** A player in the middle of the field. */
function field() {
  const w = world();
  w.sim.reset();
  w.move(standing(0, 0));
  w.wait(50);
  return w;
}

describe('tutorial simulation', () => {
  it('kills a full-health dummy with a direct hit, and charges mana for the cast', () => {
    const w = field();
    const target = w.sim.spawnDummy(dummyAt(24, -8));
    w.shootAt(target);
    w.wait(1500);

    expect(w.sim.dummies).toHaveLength(0);
    expect(w.of('kill')).toEqual([{ type: 'kill', targetId: target.id, direct: true }]);
    expect(w.told('playerDead')[0]).toMatchObject({ killerId: PLAYER_ID, victimId: target.id, bonuses: ['directHit'] });
    expect(w.told('manaChanged')).toContainEqual({ mana: 95 });
  });

  it('splashes for less than a direct hit, and wider the longer it flew', () => {
    const w = field();
    const near = w.sim.spawnDummy(dummyAt(15, -5));
    const far = w.sim.spawnDummy(dummyAt(46, -14));
    w.shootBeside(near, 4);
    w.wait(1500);
    w.shootBeside(far, 4);
    w.wait(2000);

    const [first, second] = w.of('damage');
    expect(first).toMatchObject({ targetId: near.id, direct: false });
    expect(second).toMatchObject({ targetId: far.id, direct: false });
    for (const hit of [first, second]) {
      expect(hit.damage).toBeGreaterThanOrEqual(1);
      expect(hit.damage).toBeLessThanOrEqual(30);
    }
    expect(second.flight).toBeGreaterThan(first.flight);
    expect(second.reach).toBeGreaterThan(first.reach);
  });

  it('blocks a shot from the front, gives mana for it, and not one from behind', () => {
    const w = field();
    w.sim.reset({ mana: 40 });
    w.sim.refillMana = false;
    const shooter = w.sim.spawnDummy(dummyAt(30, 0, { script: { kind: 'shooter', everyMs: 3000, firstMs: 100 } }));
    w.face(shooter.position);
    w.sim.emit('setShield', { up: true });
    w.wait(1500);

    expect(w.of('block')).toHaveLength(1);
    expect(w.sim.player.health).toBe(100);
    // 15 for a direct hit, on top of slow regeneration.
    expect(w.sim.player.mana).toBeGreaterThan(55);
    expect(w.sim.player.mana).toBeLessThan(60);

    w.move(w.sim.player.position, { x: -1, y: 0, z: 0 });
    w.wait(3000);
    expect(w.of('block')).toHaveLength(1);
    expect(w.sim.player.health).toBeLessThan(100);
    expect(w.told('knockback').length).toBeGreaterThan(0);
  });

  it('gives each potion its effect', () => {
    const w = field();
    w.sim.setHealth(40);
    const heal = w.sim.spawnBox('heal', ...spot(12, 0));
    w.move(standing(12, 0));
    w.wait(50);
    expect(w.sim.player.health).toBe(65);
    expect(w.told('potionTaken')[0]).toEqual({ spotId: heal.id, playerId: PLAYER_ID, type: 'heal' });

    for (const type of ['speed', 'poison', 'invincible'] as const) {
      w.sim.spawnBox(type, ...spot(12, 0));
      w.wait(50);
      expect(w.sim.hasEffect(type)).toBe(true);
    }
    expect(w.told('playerEffect').map((e) => e.effect)).toEqual(['speed', 'poison', 'invincible']);
    w.wait(10_000);
    expect(w.sim.hasEffect('invincible')).toBe(false);
  });

  it('ticks poison on a dummy that survives the hit', () => {
    const w = field();
    w.sim.spawnBox('poison', ...spot(0, 0));
    w.wait(50);
    const sturdy = w.sim.spawnDummy(dummyAt(20, 0, { health: 250 }));
    w.shootAt(sturdy);
    w.wait(7000);

    expect(w.of('damage')[0]).toMatchObject({ damage: 100, direct: true });
    expect(w.of('poisonTick')).toHaveLength(5);
    expect(w.told('poisonTick')).toHaveLength(5);
  });

  it('takes no damage while invincible', () => {
    const w = field();
    w.sim.spawnBox('invincible', ...spot(0, 0));
    w.wait(50);
    w.sim.spawnDummy(dummyAt(30, 0, { script: { kind: 'shooter', everyMs: 2000, firstMs: 100 } }));
    w.wait(1500);

    expect(w.of('absorbed')).toHaveLength(1);
    expect(w.sim.player.health).toBe(100);
  });

  it('stomps harder up close and from higher up', () => {
    const w = field();
    const spawn = () => [6, 14, 21].map((east) => w.sim.spawnDummy(dummyAt(east, 0, { health: 1000 })));
    spawn();
    w.slam();
    w.wait(2500);
    const [flat] = w.of('stomp');
    expect(flat.power).toBe(1);
    const byDistance = [...flat.hits].sort((a, b) => a.distance - b.distance).map((h) => h.damage);
    expect(byDistance).toHaveLength(3);
    expect(byDistance[0]).toBeGreaterThan(byDistance[1]);
    expect(byDistance[1]).toBeGreaterThan(byDistance[2]);

    const here = standing(0, 0);
    w.slam({ ...here, y: here.y + 30 }, here);
    w.wait(100);
    const high = w.of('stomp')[1];
    expect(high.power).toBeCloseTo(2);
    expect(Math.max(...high.hits.map((h) => h.damage))).toBeGreaterThan(Math.max(...byDistance) * 1.9);
  });

  it('has both attacks, on one mana bar', () => {
    const w = field();
    w.sim.refillMana = false;
    w.slam();
    w.shootAt(w.sim.spawnDummy(dummyAt(24, -8)));
    w.wait(50); // events arrive on the next tick
    expect(w.of('stomp')).toHaveLength(1);
    expect(w.told('fireballSpawned')).toHaveLength(1);
    expect(w.sim.player.mana).toBeCloseTo(80, 0);
  });

  it('stacks health past 100 with every box', () => {
    const w = field();
    w.sim.spawnBox('heal', ...spot(0, 0));
    w.wait(50);
    expect(w.sim.boxes).toHaveLength(0);
    expect(w.sim.player.health).toBe(125);

    w.sim.spawnBox('heal', ...spot(0, 0));
    w.wait(50);
    expect(w.sim.player.health).toBe(150);
  });

  it('levels up at 2 and 4 kills, and drops back on death', () => {
    const w = field();
    for (let i = 0; i < 4; i++) {
      w.shootAt(w.sim.spawnDummy(dummyAt(20, 0)));
      w.wait(1000);
      expect(w.sim.player.level).toBe(i < 1 ? 1 : i < 3 ? 2 : 3);
    }
    expect(w.told('playerLevel').map((l) => l.level)).toEqual([2, 3]);

    // A level 3 player's direct hit does 300.
    const sturdy = w.sim.spawnDummy(dummyAt(20, 0, { health: 1000 }));
    w.shootAt(sturdy);
    w.wait(1000);
    expect(w.of('damage').at(-1)).toMatchObject({ damage: 300, direct: true });
    w.sim.clearDummies();

    w.sim.minHealth = 0;
    w.sim.spawnDummy(dummyAt(30, 0, { script: { kind: 'shooter', everyMs: 9000, firstMs: 100 } }));
    w.wait(1000);
    expect(w.sim.player.isDead).toBe(true);
    expect(w.sim.player.level).toBe(1);
    w.wait(3000);
    expect(w.sim.player).toMatchObject({ isDead: false, health: 100 });
    expect(w.told('playerRespawned')).toHaveLength(1);
  });

  it('never lets damage take the player below 1 outside the final fight', () => {
    const w = field();
    w.sim.spawnDummy(dummyAt(30, 0, { script: { kind: 'shooter', everyMs: 1000, firstMs: 100 } }));
    w.wait(4000);

    expect(w.sim.player.health).toBe(1);
    expect(w.sim.player.isDead).toBe(false);
    expect(w.told('youDied')).toHaveLength(0);
  });
});

/** A box's x and z. */
function spot(east: number, south: number): [number, number] {
  const { x, z } = ground(east, south);
  return [x, z];
}

describe('tutorial climb', () => {
  // TPP's movement: run speed 24, jump speed 25, gravity 39.2.
  const DT = 1 / 60;
  /** Runs at the cliff from `side` along it, pressing jump `everyS` seconds. Presses needed, or null if it never gets up. */
  function climb(side: number, everyS: number, maxPresses = Infinity): number | null {
    let { x, y, z } = standingAtCliff(-16, side);
    const goal = standingAtCliff(20, side);
    const length = Math.hypot(goal.x - x, goal.z - z);
    const step = { x: ((goal.x - x) / length) * 24 * DT, z: ((goal.z - z) / length) * 24 * DT };
    let vy = 0;
    let presses = 0;
    let sincePress = 0;
    y -= 3; // feet from here on
    for (let t = 0; t < 15; t += DT) {
      const under = terrainHeight(x, z);
      const grounded = y <= under + 1;
      const move = climbStep(Math.max(y, under), x, z, step.x, step.z);
      const blocked = move.blocked;
      x += move.dx;
      z += move.dz;
      sincePress += DT;
      if (!grounded) vy -= 39.2 * DT;
      else if ((blocked || presses > 0) && sincePress >= everyS && presses < maxPresses) {
        vy = 25;
        presses++;
        sincePress = 0;
      }
      y += vy * DT;
      const now = terrainHeight(x, z);
      if (y < now) {
        y = now;
        vy = 0;
      }
      if (onTableLand({ x, y: y + 3, z })) return presses;
    }
    return null;
  }

  it('takes several presses, wherever along the cliff and however fast', () => {
    for (const side of [-8, -4, 0, 4, 8]) {
      for (const everyS of [0.4, 0.7, 1, 1.5]) {
        const presses = climb(side, everyS);
        expect(presses).not.toBeNull();
        expect(presses).toBeGreaterThanOrEqual(3);
        expect(presses).toBeLessThanOrEqual(12);
      }
      expect(climb(side, 1, 1)).toBeNull(); // one jump is not enough
    }
  });

  it('knows when the player is up there', () => {
    expect(onTableLand(standingAtCliff(9))).toBe(true);
    expect(onTableLand(standingAtCliff(-16))).toBe(false);
    const above = standingAtCliff(-10);
    expect(onTableLand({ ...above, y: TABLE_LAND_Y + 2 })).toBe(false); // in the air
    expect(TABLE_LAND_Y - standingAtCliff(-12).y).toBeGreaterThan(24);
  });
});

describe('tutorial lessons', () => {
  type World = ReturnType<typeof world>;

  /** How a player gets through each lesson. */
  const PLAY: Record<string, (w: World, runner: TutorialRunner) => void> = {
    move: (w) => {
      for (let i = 0; i < 12; i++) {
        w.move(w.sim.player.position, { x: Math.cos(i * 0.2), y: 0, z: Math.sin(i * 0.2) });
        w.wait(32);
      }
      w.move(standing(24, 0));
      w.wait(32);
      w.move(standing(24, 0), undefined, { x: 0, y: 25, z: 0 });
      w.wait(32);
    },
    direct: (w) => {
      for (let i = 0; i < 2; i++) {
        w.shootAt(w.sim.dummies[0]);
        w.wait(900);
      }
    },
    splash: (w) => {
      w.shootBeside(w.sim.dummies.find((d) => d.spec.name === 'Near dummy')!, 4);
      w.wait(1000);
      w.shootBeside(w.sim.dummies.find((d) => d.spec.name === 'Far dummy')!, 4);
      w.wait(2000);
    },
    shield: (w) => {
      w.face(w.sim.dummies[0].position);
      w.sim.emit('setShield', { up: true });
      w.wait(8000);
      w.sim.emit('setShield', { up: false });
    },
    potions: (w, runner) => {
      const have = (key: string) => runner.getSnapshot().objectives.find((o) => o.key === key)!.have;
      const take = () => {
        const [box] = w.sim.boxes;
        w.move(standing(box.x - ground(0, 0).x, box.z - ground(0, 0).z));
        w.wait(50);
      };
      take();
      expect(have('heal')).toBe(1);
      w.wait(50);

      take();
      for (let i = 0; i < 40; i++) {
        w.move(standing(12 + (i % 2), -12));
        w.wait(FRAME_MS);
      }
      expect(have('speed')).toBe(1);
      w.wait(50);

      take();
      w.shootAt(w.sim.dummies[0]);
      w.wait(4500);
      expect(have('poison')).toBe(1);

      take();
      w.wait(2500);
    },
    stomp: (w) => {
      w.slam();
      w.wait(50);
    },
    climb: (w) => {
      w.move(standingAtCliff(8));
      w.wait(50);
    },
    'high-slam': (w) => {
      // Straight off the edge, without even a jump first.
      w.slam({ ...standingAtCliff(-10), y: TABLE_LAND_Y }, standingAtCliff(-10));
      w.wait(100);
      w.move(standingAtCliff(-9, -13));
      w.wait(100);
    },
    levels: (w) => {
      for (let i = 0; i < 4; i++) {
        w.shootAt(w.sim.dummies[0]);
        w.wait(1400);
      }
    },
    final: (w, runner) => {
      w.wait(100);
      for (let i = 0; i < 20 && runner.getSnapshot().phase === 'playing'; i++) {
        const foe = w.sim.dummies[0];
        const lead = Math.hypot(foe.position.x - w.sim.player.position.x, foe.position.z - w.sim.player.position.z) / 45;
        w.shoot({
          x: foe.position.x + foe.velocity.x * lead,
          y: foe.position.y - 1.5,
          z: foe.position.z + foe.velocity.z * lead,
        });
        w.wait(1500);
      }
    },
    rival: (w, runner) => {
      w.sim.cover = buildCover([]); // as the page does for a treeless lesson
      for (let i = 0; i < 60 && runner.getSnapshot().id === 'rival' && runner.getSnapshot().objectives[0].have < 3; i++) {
        const [foe] = w.sim.dummies;
        if (foe && !w.sim.player.isDead) {
          const beside = { x: foe.position.x - 4, z: foe.position.z };
          w.slam({ ...beside, y: terrainHeight(beside.x, beside.z) + 3 });
        }
        w.wait(1500);
      }
    },
  };

  it('can all be finished by playing them', () => {
    const w = world();
    // The page stands the player where the simulation says.
    const runner = w.run();
    for (let i = 0; i < LESSONS.length; i++) {
      const { id, index } = runner.getSnapshot();
      expect(index).toBe(i);
      expect(id).toBe(LESSONS[i].id);
      PLAY[id](w, runner);
      const after = runner.getSnapshot();
      // Either every goal is met, or it has already moved on.
      if (after.index === i) {
        expect({ id, left: after.objectives.filter((o) => o.have < o.need).map((o) => o.key) }).toEqual({ id, left: [] });
      }
      // On to the next.
      w.wait(NEXT_AFTER_MS + 100);
      expect(runner.getSnapshot().phase === 'end' || runner.getSnapshot().index === i + 1).toBe(true);
    }
    expect(runner.getSnapshot().phase).toBe('end');
    expect(w.sim.dummies).toHaveLength(0);
  });

  it('can all be skipped, and replayed', () => {
    const w = world();
    const runner = w.run();
    const seen: string[] = [];
    while (runner.getSnapshot().phase !== 'end') {
      seen.push(runner.getSnapshot().id);
      runner.skip();
      w.wait(50);
    }
    expect(seen).toEqual(LESSONS.map((l) => l.id));

    runner.replay();
    w.wait(50);
    expect(runner.getSnapshot()).toMatchObject({ phase: 'playing', index: 0 });
  });

  it('can be won with slams too', () => {
    const w = world();
    const runner = w.run();
    while (runner.getSnapshot().id !== 'final') runner.skip();
    w.wait(100);
    for (let i = 0; i < 6 && runner.getSnapshot().phase === 'playing'; i++) {
      const foe = w.sim.dummies[0];
      const beside = { x: foe.position.x - 4, z: foe.position.z };
      w.slam({ ...beside, y: terrainHeight(beside.x, beside.z) + 3 });
      w.wait(1500);
    }

    expect(runner.getSnapshot().objectives[0].have).toBe(1);
  });

  it('starts the final fight over when the player dies', () => {
    const w = world();
    const runner = w.run();
    while (runner.getSnapshot().id !== 'final') runner.skip();
    w.wait(100);
    const first = w.sim.dummies[0].id;
    w.move(standing(24, -10));
    w.sim.setHealth(1);
    w.wait(6000);
    expect(w.told('youDied').length).toBeGreaterThan(0);
    w.wait(3500);

    expect(runner.getSnapshot()).toMatchObject({ phase: 'playing', id: 'final' });
    expect(w.sim.player.isDead).toBe(false);
    expect(w.sim.dummies).toHaveLength(1);
    expect(w.sim.dummies[0].id).not.toBe(first);
  });

  it('goes on with the trained bot when the player dies, on bare ground', () => {
    const w = world();
    const runner = w.run();
    expect(runner.getSnapshot().treeless).toBe(false);
    while (runner.getSnapshot().id !== 'rival') runner.skip();
    expect(runner.getSnapshot().treeless).toBe(true);
    w.wait(100);
    const first = w.sim.dummies[0].id;
    // Stands still until the bot finds and kills them.
    for (let i = 0; i < 60 && !w.told('playerRespawned').length; i++) w.wait(1000);

    expect(w.told('youDied').length).toBeGreaterThan(0);
    expect(runner.getSnapshot()).toMatchObject({ phase: 'playing', id: 'rival' });
    expect(w.sim.dummies[0].id).toBe(first);
  });

  it('has something to show for every lesson on touch and on mouse', () => {
    for (const lesson of LESSONS) {
      for (const touch of [true, false]) expect(lesson.text(touch)).not.toMatch(/undefined|NaN/);
    }
  });
});
