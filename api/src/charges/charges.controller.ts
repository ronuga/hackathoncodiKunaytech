import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { SessionUser } from '../auth/session-user.js';
import { SESSION_COOKIE, SessionService } from '../auth/session.service.js';
import { PEY_COOKIE, PeyAccountService } from '../pey/pey-account.service.js';
import type {
  Charge,
  ChargeDetail,
  ChargeList,
  PaymentCheck,
  PublicCharge,
} from './charge.js';
import { ChargesService, type NewCharge } from './charges.service.js';

@Controller('charges')
export class ChargesController {
  constructor(
    private readonly sessions: SessionService,
    private readonly accounts: PeyAccountService,
    private readonly charges: ChargesService,
  ) {}

  @Post()
  @HttpCode(201)
  async create(@Req() req: Request, @Body() body: NewCharge): Promise<Charge> {
    if (!req.is('application/json')) throw new UnsupportedMediaTypeException();
    const user = await this.requireUser(req);
    const account = this.accounts.open(user.id, req.cookies?.[PEY_COOKIE]);
    return this.charges.create(user.id, account, body ?? {});
  }

  @Get('current')
  async current(@Req() req: Request): Promise<{ charge: PublicCharge | null }> {
    const user = await this.requireUser(req);
    return { charge: await this.charges.current(user.id) };
  }

  @Get('screen')
  async screen(@Req() req: Request): Promise<{ autoTutorial: boolean }> {
    const user = await this.requireUser(req);
    return { autoTutorial: this.charges.autoTutorial(user.id) };
  }

  @Put('screen')
  async setScreen(
    @Req() req: Request,
    @Body() body: { autoTutorial?: unknown },
  ): Promise<{ autoTutorial: boolean }> {
    if (!req.is('application/json')) throw new UnsupportedMediaTypeException();
    const user = await this.requireUser(req);
    return {
      autoTutorial: this.charges.setAutoTutorial(user.id, body?.autoTutorial),
    };
  }

  @Get()
  async list(
    @Req() req: Request,
    @Query('status') status?: string,
    @Query('profile') profile?: string,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ): Promise<ChargeList> {
    const user = await this.requireUser(req);
    return this.charges.list(user.id, { status, profile, limit, cursor });
  }

  @Get('verify')
  async verify(
    @Req() req: Request,
    @Query('amount') amount?: string,
    @Query('at') at?: string,
    @Query('ref') ref?: string,
    @Query('business') business?: string,
  ): Promise<PaymentCheck> {
    const user = await this.requireUser(req);
    return this.charges.verify(user.id, { amount, at, ref, business });
  }

  @Get(':id/detail')
  async detail(
    @Req() req: Request,
    @Param('id') id: string,
  ): Promise<ChargeDetail> {
    const user = await this.requireUser(req);
    return this.charges.detail(user.id, id);
  }

  @Post(':id/events')
  @HttpCode(204)
  async share(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: { kind?: unknown; phone?: unknown },
  ): Promise<void> {
    if (!req.is('application/json')) throw new UnsupportedMediaTypeException();
    const user = await this.requireUser(req);
    this.charges.share(user.id, id, body?.kind, body?.phone);
  }

  @Post(':id/regenerate')
  @HttpCode(201)
  async regenerate(
    @Req() req: Request,
    @Param('id') id: string,
  ): Promise<Charge> {
    const user = await this.requireUser(req);
    const account = this.accounts.open(user.id, req.cookies?.[PEY_COOKIE]);
    return this.charges.regenerate(user.id, account, id);
  }

  @Get(':id')
  async get(@Req() req: Request, @Param('id') id: string): Promise<Charge> {
    const user = await this.requireUser(req);
    return this.charges.get(user.id, id);
  }

  @Delete(':id')
  @HttpCode(204)
  async cancel(@Req() req: Request, @Param('id') id: string): Promise<void> {
    const user = await this.requireUser(req);
    this.charges.cancel(user.id, id);
  }

  @Get(':id/public')
  async public(
    @Res({ passthrough: true }) res: Response,
    @Param('id') id: string,
  ): Promise<PublicCharge> {
    res.set('Cache-Control', 'no-store');
    return this.charges.public(id);
  }

  @Get(':id/logo')
  logo(@Res() res: Response, @Param('id') id: string): void {
    const logo = this.charges.logo(id);
    res
      .set({
        'Content-Type': logo.type,
        'Content-Length': String(logo.bytes.length),
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'",
      })
      .send(logo.bytes);
  }

  private async requireUser(req: Request): Promise<SessionUser> {
    const user = await this.sessions.readSession(req.cookies?.[SESSION_COOKIE]);
    if (!user) throw new UnauthorizedException();
    return user;
  }
}
