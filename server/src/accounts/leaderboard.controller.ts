import { BadRequestException, Controller, Get, Headers, Query } from '@nestjs/common';

import { type Leaderboard } from '../../../shared/leaderboard';
import { AccountsService } from './accounts.service';
import { LeaderboardService } from './leaderboard.service';

@Controller('leaderboard')
export class LeaderboardController {
  constructor(
    private readonly boards: LeaderboardService,
    private readonly accounts: AccountsService,
  ) {}

  /** Open to everyone; with a session it also has the caller's own place. */
  @Get()
  board(@Query('mode') mode: string = 'ffa', @Headers('authorization') header?: string): Leaderboard {
    if (mode !== 'ffa' && mode !== 'teams') throw new BadRequestException('Mode must be ffa or teams.');
    const token = /^Bearer (\S+)$/.exec(header ?? '')?.[1];
    return this.boards.get(mode, token ? this.accounts.accountFor(token)?.id : undefined);
  }
}
