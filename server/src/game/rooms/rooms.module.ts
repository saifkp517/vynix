import { Module } from '@nestjs/common';

import { PlayersModule } from '../players/players.module';

import { RoomsService } from './rooms.service';

@Module({
  imports: [PlayersModule],

  providers: [RoomsService],

  exports: [RoomsService],
})
export class RoomsModule {}
