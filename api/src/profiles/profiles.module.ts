import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PeyModule } from '../pey/pey.module.js';
import { ProfilesController } from './profiles.controller.js';
import { ProfilesService } from './profiles.service.js';
import { TeamController } from './team.controller.js';
import { TeamService } from './team.service.js';

@Module({
  imports: [AuthModule, PeyModule],
  controllers: [ProfilesController, TeamController],
  providers: [ProfilesService, TeamService],
  exports: [ProfilesService],
})
export class ProfilesModule {}
