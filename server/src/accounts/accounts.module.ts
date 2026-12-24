import { Module } from '@nestjs/common';
import { AccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';
import { FriendsService } from './friends.service';
import { LeaderboardController } from './leaderboard.controller';
import { LeaderboardService } from './leaderboard.service';
import { LivesService } from './lives.service';

@Module({
  controllers: [AccountsController, LeaderboardController],
  providers: [AccountsService, FriendsService, LivesService, LeaderboardService],
  exports: [AccountsService, FriendsService, LivesService, LeaderboardService],
})
export class AccountsModule {}
