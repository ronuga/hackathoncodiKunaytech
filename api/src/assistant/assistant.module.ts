import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ProfilesModule } from '../profiles/profiles.module.js';
import { AssistantController } from './assistant.controller.js';
import { AssistantService } from './assistant.service.js';

@Module({
  imports: [AuthModule, ProfilesModule],
  controllers: [AssistantController],
  providers: [AssistantService],
})
export class AssistantModule {}
