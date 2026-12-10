import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { SessionUser } from '../auth/session-user.js';
import { SESSION_COOKIE, SessionService } from '../auth/session.service.js';
import { LoyaltyService } from './loyalty.service.js';

@Controller('loyalty')
export class LoyaltyController {
  constructor(
    private readonly sessions: SessionService,
    private readonly loyalty: LoyaltyService,
  ) {}

  @Get()
  async overview(@Req() req: Request, @Query('businessId') businessId: string) {
    return this.loyalty.overview(await this.requireUser(req), businessId);
  }

  @Put()
  async save(
    @Req() req: Request,
    @Body() body: { businessId?: unknown; design?: unknown; active?: unknown },
  ) {
    this.requireJson(req);
    return this.loyalty.save(await this.requireUser(req), body ?? {});
  }

  @Post('redeem')
  @HttpCode(200)
  async redeem(
    @Req() req: Request,
    @Body()
    body: {
      businessId?: unknown;
      customerId?: unknown;
      milestone?: unknown;
      cycle?: unknown;
    },
  ) {
    this.requireJson(req);
    return this.loyalty.redeem(await this.requireUser(req), body ?? {});
  }

  @Get('charge/:chargeId')
  forCharge(@Param('chargeId') chargeId: string) {
    return { card: this.loyalty.forCharge(chargeId) };
  }

  private requireJson(req: Request): void {
    if (!req.is('application/json')) throw new UnsupportedMediaTypeException();
  }

  private async requireUser(req: Request): Promise<SessionUser> {
    const user = await this.sessions.readSession(req.cookies?.[SESSION_COOKIE]);
    if (!user) throw new UnauthorizedException();
    return user;
  }
}
