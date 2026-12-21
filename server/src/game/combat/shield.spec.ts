import { Vector3 } from 'three';

jest.mock('../players/players.service', () => ({ PlayersService: class PlayersService {} }));
jest.mock('../redis/redis.service', () => ({ RedisService: class RedisService {} }));

import { shieldBlocks } from './combat.service';
import { PLAYER_HITBOX_Y_OFFSET } from '../players/players.types';

const eye = new Vector3(5, 20, -3);
const body = eye.clone().setY(eye.y - PLAYER_HITBOX_Y_OFFSET);
const dir = (yawDeg: number, pitchDeg: number) => {
  const [y, p] = [yawDeg, pitchDeg].map((d) => (d * Math.PI) / 180);
  return new Vector3(Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p));
};
/** Aiming at `aim`, is a blast 3 units away towards `from` blocked? */
const blocks = (aim: Vector3, from: Vector3) => shieldBlocks(eye, aim, body.clone().addScaledVector(from, 3));

describe('shield', () => {
  it.each([0, 90, 200])('covers 60 degrees each way, up and down like left and right (heading %i)', (yaw) => {
    for (const s of [-1, 1]) {
      expect(blocks(dir(yaw, 0), dir(yaw + 59 * s, 0))).toBe(true);
      expect(blocks(dir(yaw, 0), dir(yaw + 61 * s, 0))).toBe(false);
      expect(blocks(dir(yaw, 0), dir(yaw, 59 * s))).toBe(true);
      expect(blocks(dir(yaw, 0), dir(yaw, 61 * s))).toBe(false);
    }
  });

  it('stops a blast from above only when aimed up at it, and then not one from below', () => {
    expect(blocks(dir(0, 0), dir(0, 90))).toBe(false);
    expect(blocks(dir(0, 60), dir(0, 90))).toBe(true);
    expect(blocks(dir(0, 60), dir(0, -10))).toBe(false);
  });
});
