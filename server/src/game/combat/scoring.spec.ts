import {
  ASSIST_WINDOW_MS,
  LONG_SHOT_DISTANCE,
  POINTS,
  assistersFor,
  pickKing,
  killBonuses,
  pointsFor,
} from '../../../../shared/scoring';

describe('scoring', () => {
  describe('assistersFor', () => {
    const now = 100_000;
    it('counts hits inside the window, not outside, and never the killer or victim', () => {
      const hits = new Map([
        ['a', now - 7_000],
        ['b', now - 9_000],
        ['killer', now - 1_000],
        ['victim', now - 1_000],
      ]);
      expect(assistersFor(hits, 'killer', 'victim', now)).toEqual(['a']);
    });
    it('includes a hit exactly at the window edge', () => {
      expect(assistersFor(new Map([['a', now - ASSIST_WINDOW_MS]]), 'k', 'v', now)).toEqual(['a']);
    });
  });

  describe('pickKing', () => {
    it('is the top scorer', () => {
      const ps = [
        { id: 'x', score: 200, kills: 2 },
        { id: 'v', score: 300, kills: 3 },
      ];
      expect(pickKing(ps, null)).toBe('v');
      expect(pickKing(ps, 'x')).toBe('v');
    });
    it('keeps the current king on a tie', () => {
      const ps = [
        { id: 'v', score: 200, kills: 2 },
        { id: 'x', score: 200, kills: 2 },
      ];
      expect(pickKing(ps, 'x')).toBe('x');
      expect(pickKing(ps, 'v')).toBe('v');
    });
    it('needs at least one kill (no king at match start, assists alone do not count)', () => {
      expect(pickKing([
        { id: 'v', score: 50, kills: 0 },
        { id: 'x', score: 0, kills: 0 },
      ], null)).toBeNull();
    });
  });

  describe('killBonuses / pointsFor', () => {
    it('stacks everything', () => {
      const b = killBonuses({ king: true, victimLevel: 3, directShotDistance: LONG_SHOT_DISTANCE });
      expect(b).toEqual(['kingslayer', 'level3', 'longshot']);
      expect(pointsFor(b)).toBe(POINTS.kill + POINTS.kingslayer + POINTS.level3 + POINTS.longshot);
    });
    it('no long shot for short or splash kills', () => {
      expect(killBonuses({ king: false, victimLevel: 1, directShotDistance: LONG_SHOT_DISTANCE - 1 })).toEqual([]);
      expect(killBonuses({ king: false, victimLevel: 2, directShotDistance: null })).toEqual([]);
      expect(pointsFor([])).toBe(POINTS.kill);
    });
  });
});
