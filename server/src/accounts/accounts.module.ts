import { Module } from '@nestjs/common';
import { AccountsController } from './accounts.controller';
import { AccountsService } from './accounts.service';
import { FriendsService } from './friends.service';

@Module({
  controllers: [AccountsController],
  providers: [AccountsService, FriendsService],
  exports: [AccountsService, FriendsService],
})
export class AccountsModule {}
