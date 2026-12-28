import {
  arenaLevel,
  DIFFICULTIES,
  difficultyAt,
  levelForLives,
  shiftLevel,
} from './bots.difficulty';

const lives = (kills: number, count = 20) => Array<number>(count).fill(kills);

describe('difficulty', () => {
  it('a player is worth a level for their average kills a life', () => {
    expect([0, 2, 5, 10, 80].map((k) => levelForLives(lives(k)))).toEqual([
      0, 1, 2, 3, 3,
    ]);
    expect(levelForLives(lives(1))).toBeCloseTo(0.5);
    expect(levelForLives(lives(7.5))).toBeCloseTo(2.5);
  });

  it('few lives count for less: nobody becomes a veteran in one', () => {
    expect(levelForLives([])).toBe(0);
    expect(levelForLives([10])).toBe(1);
    expect(levelForLives(lives(10, 5))).toBe(3);
  });

  it('an arena is at the average of its real players, guests being rookies', () => {
    const [guest, veteran, bot] = [{}, { level: 3 }, { isBot: true }];
    expect(arenaLevel([guest, bot])).toBe(0);
    expect(arenaLevel([veteran, bot, bot])).toBe(3);
    expect(arenaLevel([veteran, guest, bot])).toBe(1.5);
    expect(arenaLevel([veteran, guest, guest, guest, guest])).toBeCloseTo(0.6);
    expect(arenaLevel([bot])).toBeNull();
  });

  it('is between two levels in everything, and the levels themselves at whole numbers', () => {
    DIFFICULTIES.forEach((d, level) => expect(difficultyAt(level)).toEqual(d));
    expect(difficultyAt(0.5).fightSpeed).toBeCloseTo(0.625);
    expect(difficultyAt(99)).toEqual(DIFFICULTIES[3]);
  });

  it('never gets easier from one level to the next', () => {
    for (let i = 1; i < DIFFICULTIES.length; i++) {
      const [easy, hard] = [DIFFICULTIES[i - 1], DIFFICULTIES[i]];
      for (const key of [
        'fireExtraMinMs',
        'fireExtraMaxMs',
        'reactionMinMs',
        'reactionMaxMs',
        'aimError',
      ] as const)
        expect(hard[key]).toBeLessThanOrEqual(easy[key]);
      for (const key of [
        'aimLead',
        'fightSpeed',
        'strafe',
        'slams',
        'shields',
        'hunters',
      ] as const)
        expect(hard[key]).toBeGreaterThanOrEqual(easy[key]);
    }
  });

  it('moves gradually', () => {
    let [level, ticks] = [0, 0];
    while (level < 3 && ticks < 1000) ((level = shiftLevel(level, 3)), ticks++);
    expect(level).toBeCloseTo(3);
    expect(ticks).toBeGreaterThan(100); // 30 s
  });
});
