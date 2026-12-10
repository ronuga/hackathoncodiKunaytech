import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PeyModule } from '../pey/pey.module.js';
import { ProfilesModule } from '../profiles/profiles.module.js';
import { PromotionsCoreModule } from '../promotions/promotions-core.module.js';
import { ChargesController } from './charges.controller.js';
import { ChargesService } from './charges.service.js';

@Module({
  imports: [AuthModule, PeyModule, ProfilesModule, PromotionsCoreModule],
  controllers: [ChargesController],
  providers: [ChargesService],
  exports: [ChargesService],
})
export class ChargesModule {}
