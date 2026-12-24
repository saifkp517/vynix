import { Module } from '@nestjs/common';
import { AccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';
import { FriendsService } from './friends.service';
import { LivesService } from './lives.service';

@Module({
  controllers: [AccountsController],
  providers: [AccountsService, FriendsService, LivesService],
  exports: [AccountsService, FriendsService, LivesService],
})
export class AccountsModule {}
