import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Req,
  Res,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { SessionUser } from '../auth/session-user.js';
import { SESSION_COOKIE, SessionService } from '../auth/session.service.js';
import type { Business, Profiles } from './profile.js';
import { type BusinessInput, ProfilesService } from './profiles.service.js';

@Controller('profiles')
export class ProfilesController {
  constructor(
    private readonly sessions: SessionService,
    private readonly profiles: ProfilesService,
  ) {}

  @Get()
  async list(@Req() req: Request): Promise<Profiles> {
    const user = await this.requireUser(req);
    return this.profiles.list(user.id, user.email);
  }

  @Put('active')
  async setActive(
    @Req() req: Request,
    @Body() body: { id?: unknown },
  ): Promise<Profiles> {
    this.requireJson(req);
    const user = await this.requireUser(req);
    return this.profiles.setActive(user.id, body?.id, user.email);
  }

  @Post('businesses')
  @HttpCode(201)
  async create(
    @Req() req: Request,
    @Body() body: BusinessInput,
  ): Promise<Business> {
    this.requireJson(req);
    const user = await this.requireUser(req);
    return this.profiles.create(user.id, body ?? {});
  }

  @Patch('businesses/:id')
  async update(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() body: BusinessInput,
  ): Promise<Business> {
    this.requireJson(req);
    const user = await this.requireUser(req);
    return this.profiles.update(user.id, id, body ?? {});
  }

  @Delete('businesses/:id')
  @HttpCode(204)
  async remove(@Req() req: Request, @Param('id') id: string): Promise<void> {
    const user = await this.requireUser(req);
    this.profiles.remove(user.id, id);
  }

  @Get('businesses/:id/logo')
  async logo(
    @Req() req: Request,
    @Res() res: Response,
    @Param('id') id: string,
  ): Promise<void> {
    const user = await this.requireUser(req);
    const logo = this.profiles.logo(user.id, id);
    res
      .set({
        'Content-Type': logo.type,
        'Content-Length': String(logo.bytes.length),
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'",
      })
      .send(logo.bytes);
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
