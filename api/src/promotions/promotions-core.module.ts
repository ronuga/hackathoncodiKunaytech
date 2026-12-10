import { Module } from '@nestjs/common';
import { PromotionsCoreService } from './promotions-core.service.js';

@Module({
  providers: [PromotionsCoreService],
  exports: [PromotionsCoreService],
})
export class PromotionsCoreModule {}
