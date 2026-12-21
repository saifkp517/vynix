/** Fixed-window attempt counter. In memory: one server process, resets on restart. */
export class RateLimiter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** True once `key` has used up its attempts, without counting another. */
  blocked(key: string, now = Date.now()): boolean {
    const current = this.windows.get(key);
    return !!current && current.resetAt > now && current.count >= this.max;
  }

  /** Counts one attempt; false once the key is over its limit. */
  allow(key: string, now = Date.now()): boolean {
    const current = this.windows.get(key);
    if (current && current.resetAt > now) return ++current.count <= this.max;

    if (this.windows.size >= 1000) {
      for (const [k, w] of this.windows) if (w.resetAt <= now) this.windows.delete(k);
    }
    this.windows.set(key, { count: 1, resetAt: now + this.windowMs });
    return true;
  }
}
