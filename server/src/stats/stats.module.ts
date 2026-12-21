import { Module } from '@nestjs/common';

import { AccountsModule } from '../accounts/accounts.module';
import { ReplaysService } from './replays.service';
import { StatsController } from './stats.controller';
import { StatsService } from './stats.service';

@Module({
  imports: [AccountsModule],
  controllers: [StatsController],
  providers: [StatsService, ReplaysService],
  exports: [StatsService, ReplaysService],
})
export class StatsModule {}
