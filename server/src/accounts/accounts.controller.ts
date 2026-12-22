import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Ip,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { AccountsService } from './accounts.service';
import { RateLimiter } from './rate-limiter';

const bearer = (header?: string) => /^Bearer (\S+)$/.exec(header ?? '')?.[1] ?? '';

function readCredentials(body: unknown) {
  const { username, password } = (body ?? {}) as Record<string, unknown>;
  if (typeof username !== 'string' || typeof password !== 'string') {
    throw new BadRequestException('Enter a username and password.');
  }
  if (password.length > 128) {
    throw new BadRequestException('Password must be 128 characters or fewer.');
  }
  return { username: username.trim(), password };
}

@Controller('accounts')
export class AccountsController {
  private readonly signups = new RateLimiter(10, 60 * 60_000);
  private readonly logins = new RateLimiter(20, 15 * 60_000);

  constructor(private readonly accounts: AccountsService) {}

  @Post('signup')
  signup(@Body() body: unknown, @Ip() ip: string) {
    const { username, password } = readCredentials(body);
    if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) {
      throw new BadRequestException(
        'Username must be 3–16 letters, numbers or underscores.',
      );
    }
    // Default callsigns, and bots in production, are named Guest_xxxxxx.
    if (/^guest/i.test(username)) {
      throw new BadRequestException('Usernames can’t start with “Guest”.');
    }
    if (password.length < 8) {
      throw new BadRequestException('Password must be at least 8 characters.');
    }
    this.limit(this.signups, ip);
    return this.accounts.signup(username, password);
  }

  @Post('login')
  @HttpCode(200)
  login(@Body() body: unknown, @Ip() ip: string) {
    const { username, password } = readCredentials(body);
    this.limit(this.logins, ip);
    return this.accounts.login(username, password);
  }

  @Post('logout')
  @HttpCode(204)
  logout(@Headers('authorization') header?: string) {
    this.accounts.logout(bearer(header));
  }

  @Get('me')
  me(@Headers('authorization') header?: string) {
    const account = this.accounts.accountFor(bearer(header));
    if (!account) throw new UnauthorizedException('Not logged in.');
    return { account };
  }

  /** The caller's own record, for the menu's Stats page. */
  @Get('me/stats')
  myStats(@Headers('authorization') header?: string) {
    const { id } = this.me(header).account;
    return {
      totals: this.accounts.matchTotalsFor(id),
      recent: this.accounts.matchResultsFor(id),
    };
  }

  private limit(limiter: RateLimiter, ip: string) {
    if (!limiter.allow(ip)) {
      throw new HttpException(
        'Too many attempts. Try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}
