import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module.js';
import { PromotionsModule } from './promotions/promotions.module.js';
import { CustomersModule } from './customers/customers.module.js';
import { AssistantModule } from './assistant/assistant.module.js';
import { ChargesModule } from './charges/charges.module.js';
import { validateEnv } from './config/env.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthController } from './health/health.controller.js';
import { LoyaltyModule } from './loyalty/loyalty.module.js';
import { PeyModule } from './pey/pey.module.js';
import { ProfilesModule } from './profiles/profiles.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      validate: validateEnv,
    }),
    DatabaseModule,
    AuthModule,
    PeyModule,
    ProfilesModule,
    ChargesModule,
    LoyaltyModule,
    PromotionsModule,
    CustomersModule,
    AssistantModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
