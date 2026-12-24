import { Module } from '@nestjs/common';

import { MatchmakingService } from './matchmaking.service';
import { PlayersModule } from '../players/players.module';
import { PhysicsModule } from '../physics/physics.module';

@Module({
  imports: [PlayersModule, PhysicsModule],
  providers: [MatchmakingService],
  exports: [MatchmakingService],
})
export class MatchmakingModule {}
