import { Module } from '@nestjs/common';

import { MovementService } from './movement.service';
import { StatsModule } from '../../stats/stats.module';
import { PlayersModule } from '../players/players.module';
import { PhysicsModule } from '../physics/physics.module';

@Module({
  imports: [PlayersModule, PhysicsModule, StatsModule],
  providers: [MovementService],
  exports: [MovementService],
})
export class MovementModule {}
