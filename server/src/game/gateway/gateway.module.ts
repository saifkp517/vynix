import { Module } from '@nestjs/common';

import { GameGateway } from './game.gateway';
import { FriendsGateway } from '../social/friends.gateway';
import { PresenceService } from '../social/presence.service';
import { RoomsGateway } from '../social/rooms.gateway';
import { AccountsModule } from '../../accounts/accounts.module';
import { SocketStateModule } from '../socket-state/socket-state.module';
import { MatchmakingModule } from '../matchmaking/matchmaking.module';
import { RoomsModule } from '../rooms/rooms.module';
import { PlayersModule } from '../players/players.module';
import { MovementModule } from '../movement/movement.module';
import { CombatModule } from '../combat/combat.module';
import { PhysicsModule } from '../physics/physics.module';
import { BotsModule } from '../bots/bots.module';
import { VisitsModule } from '../visits/visits.module';
import { StatsModule } from '../../stats/stats.module';

@Module({
  imports: [
    AccountsModule,
    SocketStateModule,
    MatchmakingModule,
    RoomsModule,
    PlayersModule,
    MovementModule,
    CombatModule,
    PhysicsModule,
    BotsModule,
    StatsModule,
    VisitsModule,
  ],
  providers: [GameGateway, PresenceService, FriendsGateway, RoomsGateway],
  exports: [GameGateway],
})
export class GatewayModule {}
