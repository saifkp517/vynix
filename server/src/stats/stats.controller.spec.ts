import { HttpException } from '@nestjs/common';

import { StatsController } from './stats.controller';
import type { ReplaysService } from './replays.service';
import type { StatsService } from './stats.service';

const KEY = 'k'.repeat(32);

describe('StatsController access', () => {
  const env = process.env.STATS_KEY;
  let summary: jest.Mock;
  let controller: StatsController;

  const call = (header?: string, ip = '1.1.1.1', period?: string) =>
    controller.summary(header, ip, period);
  const statusOf = (fn: () => unknown) => {
    try {
      fn();
    } catch (err) {
      return (err as HttpException).getStatus();
    }
    return 200;
  };
  const codeOf = (fn: () => unknown) => {
    try {
      fn();
    } catch (err) {
      return ((err as HttpException).getResponse() as { code: string }).code;
    }
    return null;
  };

  beforeEach(() => {
    process.env.STATS_KEY = KEY;
    summary = jest.fn().mockReturnValue({ ok: true, recent: [] });
    controller = new StatsController({ summary } as unknown as StatsService, {
      list: () => [{ id: 'a' }],
      open: () => null,
    } as unknown as ReplaysService);
  });
  afterEach(() => {
    if (env === undefined) delete process.env.STATS_KEY;
    else process.env.STATS_KEY = env;
  });

  it('answers the right key', () => {
    expect(call(`Bearer ${KEY}`, '1.1.1.1', '7d')).toEqual({
      ok: true,
      recent: [],
      recordings: [{ id: 'a' }],
    });
    expect(summary).toHaveBeenCalledWith('7d', undefined, []);
  });

  it('defaults to 24 hours', () => {
    call(`Bearer ${KEY}`, '1.1.1.1', undefined);
    controller.summary(`Bearer ${KEY}`, '1.1.1.1');
    expect(summary).toHaveBeenLastCalledWith('24h', undefined, []);
  });

  it('passes on the names to hide', () => {
    controller.summary(`Bearer ${KEY}`, '1.1.1.1', '24h', ' ann, ,bob');
    expect(summary).toHaveBeenLastCalledWith('24h', undefined, ['ann', 'bob']);
    controller.summary(`Bearer ${KEY}`, '1.1.1.1', '24h', ['ann']); // ?hide=..&hide=..
    expect(summary).toHaveBeenLastCalledWith('24h', undefined, []);
  });

  it('refuses everything, even a guess at the empty key, when STATS_KEY is unset or empty', () => {
    for (const value of [undefined, '']) {
      if (value === undefined) delete process.env.STATS_KEY;
      else process.env.STATS_KEY = value;
      for (const header of [undefined, 'Bearer ', 'Bearer undefined', `Bearer ${KEY}`]) {
        expect(statusOf(() => call(header))).toBe(503);
        expect(codeOf(() => call(header))).toBe('not_configured');
      }
    }
    expect(summary).not.toHaveBeenCalled();
  });

  it.each([
    ['no header', undefined],
    ['a wrong key', 'Bearer nope'],
    ['a key that is nearly right', `Bearer ${KEY.slice(0, -1)}x`],
    ['a prefix of the key', `Bearer ${KEY.slice(0, 10)}`],
    ['the key without Bearer', KEY],
    ['a different scheme', `Basic ${KEY}`],
    ['an oversized header', `Bearer ${'a'.repeat(5000)}`],
  ])('rejects %s', (_name, header) => {
    expect(statusOf(() => call(header))).toBe(401);
    expect(codeOf(() => call(header))).toBe('bad_key');
    expect(summary).not.toHaveBeenCalled();
  });

  it('rate limits wrong keys per address, then blocks even the right key, without affecting others', () => {
    for (let i = 0; i < 10; i++) expect(statusOf(() => call('Bearer wrong', '9.9.9.9'))).toBe(401);
    expect(statusOf(() => call('Bearer wrong', '9.9.9.9'))).toBe(429);
    expect(statusOf(() => call(`Bearer ${KEY}`, '9.9.9.9'))).toBe(429);
    expect(statusOf(() => call(`Bearer ${KEY}`, '8.8.8.8'))).toBe(200);
  });

  it('does not count successful requests against the limit', () => {
    for (let i = 0; i < 50; i++) expect(statusOf(() => call(`Bearer ${KEY}`, '7.7.7.7'))).toBe(200);
  });

  it('checks the key before the period', () => {
    expect(statusOf(() => call('Bearer nope', '1.1.1.1', 'bogus'))).toBe(401);
    expect(statusOf(() => call(`Bearer ${KEY}`, '1.1.1.1', 'bogus'))).toBe(400);
  });

  it('says so when the database is unavailable', () => {
    summary.mockReturnValue(null);
    expect(statusOf(() => call(`Bearer ${KEY}`))).toBe(503);
    expect(codeOf(() => call(`Bearer ${KEY}`))).toBe('no_database');
  });

  it('never repeats the key in an error', () => {
    try {
      call('Bearer wrong-key-value');
    } catch (err) {
      expect(JSON.stringify((err as HttpException).getResponse())).not.toContain('wrong-key-value');
    }
  });
});
