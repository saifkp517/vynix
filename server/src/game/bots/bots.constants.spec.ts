import { botsWanted, teamBotsWanted } from './bots.constants';

describe('how many bots an arena has', () => {
  it.each([
    [1, 5], [5, 5], [10, 5], [11, 4], [12, 3], [13, 2], [14, 1], [15, 0], [16, 0], [20, 0],
  ])('%i real players: %i bots', (real, bots) => expect(botsWanted(real)).toBe(bots));

  it.each([
    [1, 0, 2, 3], [1, 1, 2, 2], [2, 1, 1, 2], [3, 3, 0, 0], [5, 3, 0, 2], [10, 0, 0, 5],
  ])('%i blue and %i orange players: %i and %i bots', (blue, orange, blueBots, orangeBots) =>
    expect(teamBotsWanted({ blue, orange })).toEqual({ blue: blueBots, orange: orangeBots }));
});
