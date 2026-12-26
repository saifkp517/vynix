import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Headers,
  HttpException,
  HttpStatus,
  Ip,
  NotFoundException,
  Param,
  Query,
  Res,
  ServiceUnavailableException,
  StreamableFile,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';

import { RateLimiter } from '../accounts/rate-limiter';
import { ReplaysService } from './replays.service';
import { isPeriod } from './stats.queries';
import { StatsService } from './stats.service';

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/** "ann,bob" from the query. */
const namesIn = (value: unknown): string[] =>
  typeof value === 'string' ? value.slice(0, 500).split(',').map((name) => name.trim()).filter(Boolean).slice(0, 20) : [];

/** Operator-only: every request needs `Authorization: Bearer <STATS_KEY>`. */
@Controller('stats')
export class StatsController {
  // Only wrong keys count, so the operator's own refreshes never run into it.
  private readonly failures = new RateLimiter(10, 15 * 60_000);

  constructor(
    private readonly stats: StatsService,
    private readonly replays: ReplaysService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  summary(
    @Headers('authorization') header: string | undefined,
    @Ip() ip: string,
    @Query('period') period: string = '24h',
    @Query('hide') hide?: unknown,
  ) {
    this.authorize(header, ip);
    if (!isPeriod(period)) {
      throw new BadRequestException({ code: 'bad_period', message: 'Period must be 24h, 7d or 30d.' });
    }
    const summary = this.stats.summary(period, undefined, namesIn(hide));
    if (!summary) {
      throw new ServiceUnavailableException({
        code: 'no_database',
        message: 'The stats database is unavailable.',
      });
    }
    return { ...summary, recordings: this.replays.list() };
  }

  /** Five minutes of an arena (format: shared/replay.ts). Stored gzipped, and sent as it is. */
  @Get('replays/:id')
  @Header('Cache-Control', 'no-store')
  replay(
    @Headers('authorization') header: string | undefined,
    @Ip() ip: string,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.authorize(header, ip);
    const file = this.replays.open(id);
    if (!file) {
      throw new NotFoundException({ code: 'no_replay', message: 'There is no such replay.' });
    }
    res.setHeader('Content-Encoding', 'gzip');
    return new StreamableFile(file, { type: 'application/x-ndjson' });
  }

  private authorize(header: string | undefined, ip: string): void {
    // Read on every request, never cached: unset means closed to everyone.
    const key = process.env.STATS_KEY;
    if (!key) {
      throw new ServiceUnavailableException({
        code: 'not_configured',
        message: 'Stats are not set up on this server (STATS_KEY is not set).',
      });
    }
    if (this.failures.blocked(ip)) {
      throw new HttpException(
        { code: 'rate_limited', message: 'Too many wrong keys. Try again in 15 minutes.' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const given = /^Bearer (\S{1,256})$/.exec(header ?? '')?.[1] ?? '';
    // Hashing first gives both sides one length, so the comparison leaks nothing about the key.
    if (!timingSafeEqual(sha256(given), sha256(key))) {
      this.failures.allow(ip);
      throw new UnauthorizedException({ code: 'bad_key', message: 'That key was not accepted.' });
    }
  }
}
