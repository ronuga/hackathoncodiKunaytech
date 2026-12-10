import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { PersonalQrController } from './personal-qr.controller.js';
import { PersonalQrService } from './personal-qr.service.js';
import { PeyAccountService } from './pey-account.service.js';
import { PeyController } from './pey.controller.js';
import { PeyQrService } from './pey-qr.service.js';

@Module({
  imports: [AuthModule],
  controllers: [PeyController, PersonalQrController],
  providers: [PeyAccountService, PeyQrService, PersonalQrService],
  exports: [PeyAccountService, PeyQrService],
})
export class PeyModule {}
