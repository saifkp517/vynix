import { Injectable } from '@nestjs/common';
import { InjectRedis } from '@nestjs-modules/ioredis';
import Redis from 'ioredis';

const HEAL_IF_ALIVE = `
local health = redis.call('hget', KEYS[1], 'health')
if not health or redis.call('hget', KEYS[1], 'isDead') == 'true' then return -1 end
health = tonumber(health)
if health <= 0 then return -1 end
local max = tonumber(ARGV[2])
if health >= max then return health end
health = math.min(max, health + tonumber(ARGV[1]))
redis.call('hset', KEYS[1], 'health', health)
return health
`;

@Injectable()
export class RedisService {
  constructor(
    @InjectRedis()
    private readonly redis: Redis,
  ) {}

  async hSet(
    key: string,
    value: Record<string, string>,
  ) {
    return this.redis.hset(key, value);
  }

  async hGetAll(key: string) {
    return this.redis.hgetall(key);
  }

  async hGet(key: string, field: string) {
    return this.redis.hget(key, field);
  }

  async hIncrBy(
    key: string,
    field: string,
    amount: number,
  ) {
    return this.redis.hincrby(key, field, amount);
  }

  /**
   * Adds `amount` to a living player's health, capped at `max`, in one step so a
   * hit or a respawn landing at the same moment is never overwritten with a
   * stale value. Returns the new health, or -1 when there is nothing to heal:
   * the player is dead, dying (health 0) or gone (a removed player's hash is not brought back).
   */
  async healIfAlive(key: string, amount: number, max: number): Promise<number> {
    const health = await this.redis.eval(HEAL_IF_ALIVE, 1, key, amount, max);
    return Number(health);
  }

  async sAdd(
    key: string,
    ...members: string[]
  ) {
    return this.redis.sadd(key, ...members);
  }

  async sMembers(key: string) {
    return this.redis.smembers(key);
  }

  async sCard(key: string) {
    return this.redis.scard(key);
  }

  async sRem(
    key: string,
    ...members: string[]
  ) {
    return this.redis.srem(key, ...members);
  }

  async sPopCount(key: string, count: number): Promise<string[]> {
    return this.redis.spop(key, count);
  }

  async del(...keys: string[]) {
    return this.redis.del(...keys);
  }

  async watch(...keys: string[]) {
    return this.redis.watch(...keys);
  }

  async unwatch() {
    return this.redis.unwatch();
  }

  multi() {
    return this.redis.multi();
  }

  pipeline() {
    return this.redis.pipeline();
  }

  raw() {
    return this.redis;
  }
}