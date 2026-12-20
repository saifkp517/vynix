import { Module } from '@nestjs/common';

import { CombatService } from './combat.service';
import { FireballService } from './fireball.service';
import { ManaService } from './mana.service';
import { PotionsService } from './potions.service';
import { TrapsService } from './traps.service';
import { RedisModule } from '../redis/redis.module';
import { PlayersModule } from '../players/players.module';
import { PhysicsModule } from '../physics/physics.module';

@Module({
  imports: [RedisModule, PlayersModule, PhysicsModule],
  providers: [CombatService, FireballService, PotionsService, TrapsService, ManaService],
  exports: [CombatService, FireballService, PotionsService, TrapsService, ManaService],
})
export class CombatModule {}
