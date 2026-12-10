import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Put,
  Req,
  Res,
  UnauthorizedException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { SessionUser } from '../auth/session-user.js';
import { SESSION_COOKIE, SessionService } from '../auth/session.service.js';
import { DatabaseService } from '../database/database.service.js';
import { PEY_COOKIE, PeyAccountService } from './pey-account.service.js';
import { type PeyAccountSummary, summarize } from './pey-account.js';
import { PersonalQrService } from './personal-qr.service.js';

interface ConnectBody {
  apiKey?: unknown;
  alias?: unknown;
  last4?: unknown;
}

@Controller('pey/account')
export class PeyController {
  constructor(
    private readonly sessions: SessionService,
    private readonly accounts: PeyAccountService,
    private readonly database: DatabaseService,
    private readonly personalQr: PersonalQrService,
  ) {}

  private syncBusinesses(userId: string, sealed: string | null): void {
    this.database.db
      .prepare('UPDATE businesses SET pey_account = ? WHERE user_id = ?')
      .run(sealed, userId);
  }

  @Get()
  async get(@Req() req: Request): Promise<PeyAccountSummary> {
    const user = await this.requireUser(req);
    return summarize(this.accounts.open(user.id, req.cookies?.[PEY_COOKIE]));
  }

  @Put()
  async connect(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: ConnectBody,
  ): Promise<PeyAccountSummary> {
    if (!req.is('application/json')) throw new UnsupportedMediaTypeException();
    const user = await this.requireUser(req);
    const previous = this.accounts.open(user.id, req.cookies?.[PEY_COOKIE]);

    const apiKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : '';
    if (apiKey.length < 12 || apiKey.length > 512 || /\s/.test(apiKey)) {
      throw new BadRequestException(
        'La yave de Pey no tiene el formato correcto.',
      );
    }
    const alias = typeof body?.alias === 'string' ? body.alias.trim() : '';
    if (alias.length < 1 || alias.length > 30) {
      throw new BadRequestException(
        'Ponle un nonbre a la cuenta (maximo 30 carateres).',
      );
    }
    const last4 = typeof body?.last4 === 'string' ? body.last4.trim() : '';
    if (last4 !== '' && !/^\d{4}$/.test(last4)) {
      throw new BadRequestException(
        'Los ultimos 4 dijitos deben ser 4 numeros, o dejalo vacio.',
      );
    }

    const check = await this.accounts.checkKey(apiKey);
    if (check === 'rejected') {
      throw new UnprocessableEntityException({
        code: 'pey_rejected',
        message: 'Pey no reconosio esta yave.',
      });
    }

    const account = {
      apiKey,
      alias,
      ...(last4 ? { last4 } : {}),
      verified: check === 'accepted',
    };
    const sealed = this.accounts.seal(user.id, account);
    res.cookie(PEY_COOKIE, sealed, this.accounts.cookieOptions());
    this.syncBusinesses(user.id, sealed);
    if (previous?.apiKey !== apiKey) this.personalQr.clear(user.id);
    return summarize(account);
  }

  @Delete()
  @HttpCode(204)
  async disconnect(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const user = await this.requireUser(req);
    this.syncBusinesses(user.id, null);
    this.personalQr.clear(user.id);
    res.clearCookie(PEY_COOKIE, {
      ...this.accounts.cookieOptions(),
      maxAge: undefined,
    });
  }

  private async requireUser(req: Request): Promise<SessionUser> {
    const user = await this.sessions.readSession(req.cookies?.[SESSION_COOKIE]);
    if (!user) throw new UnauthorizedException();
    return user;
  }
}
