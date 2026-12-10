import {
  BadRequestException,
  Controller,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { SessionUser } from '../auth/session-user.js';
import { SESSION_COOKIE, SessionService } from '../auth/session.service.js';
import { PEY_COOKIE, PeyAccountService } from './pey-account.service.js';
import type { PersonalQr } from './personal-qr.js';
import { PersonalQrService } from './personal-qr.service.js';

@Controller('pey/qr')
export class PersonalQrController {
  constructor(
    private readonly sessions: SessionService,
    private readonly accounts: PeyAccountService,
    private readonly personal: PersonalQrService,
  ) {}

  @Post()
  @HttpCode(200)
  async create(@Req() req: Request): Promise<{ qr: PersonalQr }> {
    const user = await this.requireUser(req);
    const account = this.accounts.open(user.id, req.cookies?.[PEY_COOKIE]);
    if (!account) {
      throw new BadRequestException({
        code: 'pey_missing',
        message: 'Conecta tu cuenta Pey para aser tu QR.',
      });
    }
    return {
      qr: await this.personal.ensure(user.id, account.apiKey, user.name),
    };
  }

  private async requireUser(req: Request): Promise<SessionUser> {
    const user = await this.sessions.readSession(req.cookies?.[SESSION_COOKIE]);
    if (!user) throw new UnauthorizedException();
    return user;
  }
}
