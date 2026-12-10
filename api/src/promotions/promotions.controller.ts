import {
  Body,
  Controller,
  Delete,
  Get,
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
import { PromotionsCoreService } from './promotions-core.service.js';
import { PromotionsService } from './promotions.service.js';

@Controller('promotions')
export class PromotionsController {
  constructor(
    private readonly sessions: SessionService,
    private readonly promotions: PromotionsService,
    private readonly core: PromotionsCoreService,
  ) {}

  @Get()
  async overview(@Req() req: Request, @Query('businessId') businessId: string) {
    return this.promotions.overview(await this.requireUser(req), businessId);
  }

  @Get('cobrar')
  async cobrar(@Req() req: Request, @Query('businessId') businessId: string) {
    return this.promotions.cobrar(await this.requireUser(req), businessId);
  }

  @Post()
  async create(
    @Req() req: Request,
    @Body()
    body: { businessId?: unknown; promotion?: unknown; active?: unknown },
  ) {
    this.requireJson(req);
    return this.promotions.create(await this.requireUser(req), body ?? {});
  }

  @Put(':id')
  async update(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: { promotion?: unknown; active?: unknown },
  ) {
    this.requireJson(req);
    return this.promotions.update(await this.requireUser(req), id, body ?? {});
  }

  @Delete(':id')
  async archive(@Req() req: Request, @Param('id') id: string) {
    return this.promotions.archive(await this.requireUser(req), id);
  }

  @Get('reward/:chargeId')
  reward(@Param('chargeId') chargeId: string) {
    return { coupon: this.core.reward(chargeId) };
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
