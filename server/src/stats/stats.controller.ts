import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Headers,
  HttpException,
  HttpStatus,
  Ip,
  Query,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';

import { RateLimiter } from '../accounts/rate-limiter';
import { isPeriod } from './stats.queries';
import { StatsService } from './stats.service';

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/** Operator-only: every request needs `Authorization: Bearer <STATS_KEY>`. */
@Controller('stats')
export class StatsController {
  // Only wrong keys count, so the operator's own refreshes never run into it.
  private readonly failures = new RateLimiter(10, 15 * 60_000);

  constructor(private readonly stats: StatsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  summary(
    @Headers('authorization') header: string | undefined,
    @Ip() ip: string,
    @Query('period') period: string = '24h',
  ) {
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

    if (!isPeriod(period)) {
      throw new BadRequestException({ code: 'bad_period', message: 'Period must be 24h, 7d or 30d.' });
    }
    const summary = this.stats.summary(period);
    if (!summary) {
      throw new ServiceUnavailableException({
        code: 'no_database',
        message: 'The stats database is unavailable.',
      });
    }
    return summary;
  }
}
