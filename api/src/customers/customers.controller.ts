import {
  Controller,
  Get,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { SESSION_COOKIE, SessionService } from '../auth/session.service.js';
import { CustomersService } from './customers.service.js';

@Controller('customers')
export class CustomersController {
  constructor(
    private readonly sessions: SessionService,
    private readonly customers: CustomersService,
  ) {}

  @Get('all')
  async all(@Req() req: Request) {
    const user = await this.sessions.readSession(req.cookies?.[SESSION_COOKIE]);
    if (!user) throw new UnauthorizedException();
    return this.customers.all(user);
  }

  @Get()
  async list(@Req() req: Request, @Query('businessId') businessId: string) {
    const user = await this.sessions.readSession(req.cookies?.[SESSION_COOKIE]);
    if (!user) throw new UnauthorizedException();
    return this.customers.list(user, businessId);
  }
}
