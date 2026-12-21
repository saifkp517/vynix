import { Module } from '@nestjs/common';

import { CombatService } from './combat.service';
import { FireballService } from './fireball.service';
import { ManaService } from './mana.service';
import { PotionsService } from './potions.service';
import { StompService } from './stomp.service';
import { RedisModule } from '../redis/redis.module';
import { PlayersModule } from '../players/players.module';
import { PhysicsModule } from '../physics/physics.module';

@Module({
  imports: [RedisModule, PlayersModule, PhysicsModule],
  providers: [CombatService, FireballService, StompService, PotionsService, ManaService],
  exports: [CombatService, FireballService, StompService, PotionsService, ManaService],
})
export class CombatModule {}
