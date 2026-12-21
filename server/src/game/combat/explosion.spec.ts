import { Vector3 } from 'three';

import {
  EXPLOSION_DAMAGE_CENTER,
  EXPLOSION_DAMAGE_EDGE,
  KNOCKBACK_CENTER,
  KNOCKBACK_EDGE,
  explosionDamage,
  knockbackImpulse,
  knockbackMagnitude,
} from './explosion';
import { EXPLOSION_RADIUS } from '../../../../shared/fireball';

describe('explosion damage falloff', () => {
  it('is full at the centre, an eighth of the way up halfway out, and the edge value at the radius', () => {
    expect(explosionDamage(0)).toBe(EXPLOSION_DAMAGE_CENTER);
    expect(explosionDamage(EXPLOSION_RADIUS / 2)).toBeCloseTo(EXPLOSION_DAMAGE_EDGE + (EXPLOSION_DAMAGE_CENTER - EXPLOSION_DAMAGE_EDGE) / 8, 6);
    expect(explosionDamage(EXPLOSION_RADIUS)).toBe(EXPLOSION_DAMAGE_EDGE);
  });

  it('is zero outside the radius', () => {
    expect(explosionDamage(EXPLOSION_RADIUS + 0.01)).toBe(0);
    expect(explosionDamage(50)).toBe(0);
  });

  it('never increases with distance', () => {
    let previous = Infinity;
    for (let d = 0; d <= EXPLOSION_RADIUS; d += 0.25) {
      const damage = explosionDamage(d);
      expect(damage).toBeLessThanOrEqual(previous);
      previous = damage;
    }
  });
});

describe('explosion knockback', () => {
  it('falls off linearly from the centre value to the edge value, and is zero outside', () => {
    expect(knockbackMagnitude(0)).toBe(KNOCKBACK_CENTER);
    expect(knockbackMagnitude(EXPLOSION_RADIUS / 2)).toBeCloseTo((KNOCKBACK_CENTER + KNOCKBACK_EDGE) / 2, 6);
    expect(knockbackMagnitude(EXPLOSION_RADIUS)).toBe(KNOCKBACK_EDGE);
    expect(knockbackMagnitude(EXPLOSION_RADIUS + 0.5)).toBe(0);
  });

  it('pushes away from the blast and tilts upward', () => {
    const impulse = knockbackImpulse(new Vector3(0, 0, 0), new Vector3(3, 0, 0));
    expect(impulse.x).toBeGreaterThan(0);
    expect(impulse.y).toBeGreaterThan(0);
    expect(impulse.z).toBeCloseTo(0, 9);
    expect(impulse.length()).toBeCloseTo(knockbackMagnitude(3), 6);
  });

  it('throws a body sitting on the centre straight up', () => {
    const impulse = knockbackImpulse(new Vector3(1, 2, 3), new Vector3(1, 2, 3));
    expect(impulse.x).toBeCloseTo(0, 9);
    expect(impulse.z).toBeCloseTo(0, 9);
    expect(impulse.y).toBeCloseTo(KNOCKBACK_CENTER, 6);
  });
});
