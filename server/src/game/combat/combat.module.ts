import { Module } from '@nestjs/common';

import { CombatService } from './combat.service';
import { FireballService } from './fireball.service';
import { PotionsService } from './potions.service';
import { RedisModule } from '../redis/redis.module';
import { PlayersModule } from '../players/players.module';
import { PhysicsModule } from '../physics/physics.module';

@Module({
  imports: [RedisModule, PlayersModule, PhysicsModule],
  providers: [CombatService, FireballService, PotionsService],
  exports: [CombatService, FireballService, PotionsService],
})
export class CombatModule {}
