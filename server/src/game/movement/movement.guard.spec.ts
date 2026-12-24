import { Vector3 } from 'three';

import { MovementGuard } from './movement.guard';

const HEIGHT = 3; // eye level
const TICK = 50;

describe('MovementGuard', () => {
  let guard: MovementGuard;
  let at: Vector3;
  let now: number;
  let cliff: boolean;
  /** Flat ground with a canopy top at 30 for x < -50, and a cliff rising from x = 100 when `cliff`. */
  beforeEach(() => {
    cliff = false;
    now = 1_000_000;
    at = new Vector3(0, HEIGHT, 0);
    const groundAt = (x: number) => (cliff ? Math.max(0, Math.min(26, (x - 100) * 6)) : 0);
    guard = new MovementGuard({
      groundAt,
      onCanopy: (x, y) => x < -50 && Math.abs(y - HEIGHT - 30) < 1,
    });
    move(0, 0); // the client has heard where it is
  });

  const go = (to: Vector3, ms = TICK, speed = 1) => {
    now += ms;
    const verdict = guard.check('p', at, to, speed, now);
    if (verdict === 'ok') at = to;
    return verdict;
  };
  const move = (dx: number, dy: number, ms = TICK, speed = 1) => go(at.clone().add(new Vector3(dx, dy, 0)), ms, speed);
  /** Messages at 20 a second for `s` seconds; how many were refused. */
  const play = (s: number, path: (t: number) => Vector3, speed = 1) => {
    let refused = 0;
    for (let t = TICK; t <= s * 1000; t += TICK) if (go(path(t / 1000), TICK, speed) !== 'ok') refused++;
    return refused;
  };

  it.each([24, 36])('lets a player run at %i units a second', (v) => {
    expect(play(10, (t) => new Vector3(v * t, HEIGHT, 0))).toBe(0);
  });

  it('lets the speed potion run faster, and a moment longer for lag, but nobody else', () => {
    const v = 36 * 1.4;
    expect(play(4, (t) => new Vector3(v * t, HEIGHT, 0), 1.4)).toBe(0);
    const x = at.x;
    expect(play(0.8, (t) => new Vector3(x + v * t, HEIGHT, 0))).toBe(0);
    const y = at.x;
    expect(play(4, (t) => new Vector3(y + v * t, HEIGHT, 0))).toBeGreaterThan(0);
  });

  it('refuses teleporting, however long they stood still first', () => {
    play(20, () => new Vector3(0, HEIGHT, 0));
    expect(move(30, 0)).toBe('reject');
    expect(move(100, 0)).toBe('reject');
    expect(at.x).toBe(0);
    // Not in small steps either.
    let got = 0;
    for (let i = 0; i < 20; i++) if (move(12, 0, 1) === 'ok') got += 12;
    expect(got).toBeLessThanOrEqual(36);
  });

  it('refuses running at twice the speed', () => {
    let far = 0;
    for (let t = 0; t < 10_000; t += TICK) if (move(72 * 0.05, 0) === 'ok') far = at.x;
    expect(far).toBeLessThan(36 * 1.15 * 10 + 36);
  });

  it('accepts everything a stalled connection delivers at once', () => {
    now += 2500;
    for (let i = 0; i < 50; i++) expect(move(36 * 0.05, 0, 0)).toBe('ok');
  });

  const jump = (v: number, from: number) => (t: number) => from + v * t - 19.6 * t * t;
  it('allows a jump and a jump off a canopy, not flying up or hovering', () => {
    const y = jump(25, HEIGHT);
    expect(play(1.25, (t) => new Vector3(0, y(t), 0))).toBe(0);

    at = new Vector3(-60, HEIGHT + 30, 0);
    move(0, 0);
    const off = jump(30, HEIGHT + 30);
    expect(play(1.5, (t) => new Vector3(-60 + 20 * t, off(t), 0))).toBe(0);

    at = new Vector3(0, HEIGHT, 0);
    move(0, 0);
    expect(play(2, (t) => new Vector3(0, HEIGHT + 20 * t, 0))).toBeGreaterThan(0);
    expect(at.y).toBeLessThan(HEIGHT + 17);
    expect(play(9, () => at.clone())).toBeGreaterThan(0); // hanging in the air
  });

  it('lets someone stand on a canopy for as long as they like', () => {
    at = new Vector3(-60, HEIGHT + 30, 0);
    expect(play(60, () => new Vector3(-60, HEIGHT + 30, 0))).toBe(0);
  });

  it('allows a slam that hangs in the air first', () => {
    const y = jump(25, HEIGHT);
    expect(play(0.6, (t) => new Vector3(0, y(t), 0))).toBe(0);
    const top = at.y;
    expect(play(1.2, () => new Vector3(0, top, 0))).toBe(0);
    expect(play(0.1, (t) => new Vector3(0, Math.max(HEIGHT, top - 65 * t), 0))).toBe(0);
  });

  it('refuses going off the map and flying up a cliff, and lifts out whoever is under the ground', () => {
    expect(move(0, -6)).toBe('ok');
    expect(at.y).toBe(HEIGHT);
    at = new Vector3(505, HEIGHT, 0);
    move(0, 0);
    expect(play(1, (t) => new Vector3(505 + 24 * t, HEIGHT, 0))).toBeGreaterThan(0);

    cliff = true;
    at = new Vector3(99, HEIGHT, 0);
    move(0, 0);
    expect(move(4, 26)).toBe('reject'); // the top, in one go
    // Jumping at the face again and again is how players get up there.
    let from = HEIGHT;
    for (const x of [100, 101.3, 102.6, 103.9]) {
      const y = jump(25, from);
      expect(play(0.6, (t) => new Vector3(x + 2.17 * t, y(t), 0))).toBe(0);
      from = at.y;
    }
    expect(at.y).toBeGreaterThan(HEIGHT + 20);
  });

  it('lets a push carry them farther and higher, once', () => {
    expect(move(16, 0)).toBe('reject');
    guard.push('p', { x: 22, y: 11, z: 0 }, now);
    // It arrives a little later, and adds to running.
    move(0, 0);
    move(0, 0);
    const y = jump(11 + 25, HEIGHT);
    expect(play(1.8, (t) => new Vector3(36 * t + (22 / 1.1) * (1 - Math.exp(-1.1 * t)), y(t), 0))).toBe(0);
    play(3, () => new Vector3(at.x, HEIGHT, 0));
    const x = at.x;
    expect(play(1.8, (t) => new Vector3(x, y(t), 0))).toBeGreaterThan(0);
  });

  it('takes the server’s word when it places them, and ignores what was sent before they heard', () => {
    const old = at.clone();
    at = new Vector3(200, HEIGHT, 0); // a respawn
    expect(go(old)).toBe('ignore');
    expect(go(old.clone().setX(1))).toBe('ignore');
    expect(move(1, 0)).toBe('ok');
    expect(go(old)).toBe('reject'); // now they know
    at = new Vector3(-200, HEIGHT, 0);
    expect(go(old)).toBe('ignore');
    now += 2000;
    expect(go(old)).toBe('reject'); // still going on about it
  });
});
