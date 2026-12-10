import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { SessionUser } from '../auth/session-user.js';
import { SESSION_COOKIE, SessionService } from '../auth/session.service.js';
import { PEY_COOKIE, PeyAccountService } from '../pey/pey-account.service.js';
import type { Profiles } from './profile.js';
import { type Team, TeamService } from './team.service.js';

@Controller('teams')
export class TeamController {
  constructor(
    private readonly sessions: SessionService,
    private readonly accounts: PeyAccountService,
    private readonly team: TeamService,
  ) {}

  @Post('join')
  async join(
    @Req() req: Request,
    @Body() body: { code?: unknown },
  ): Promise<{ business: string }> {
    this.requireJson(req);
    const user = await this.requireUser(req);
    return this.team.join(user, body?.code);
  }

  @Post('invitations/:id/accept')
  async accept(
    @Req() req: Request,
    @Param('id') id: string,
  ): Promise<Profiles> {
    const user = await this.requireUser(req);
    return this.team.acceptInvitation(user, id);
  }

  @Delete('invitations/:id')
  async decline(
    @Req() req: Request,
    @Param('id') id: string,
  ): Promise<Profiles> {
    const user = await this.requireUser(req);
    return this.team.declineInvitation(user, id);
  }

  @Get(':businessId')
  async view(
    @Req() req: Request,
    @Param('businessId') businessId: string,
  ): Promise<Team> {
    const user = await this.requireUser(req);
    const cookie = req.cookies?.[PEY_COOKIE] as string | undefined;
    const sealed =
      cookie && this.accounts.open(user.id, cookie) ? cookie : null;
    return this.team.view(user, businessId, sealed);
  }

  @Post(':businessId/code/rotate')
  @HttpCode(200)
  async rotateCode(
    @Req() req: Request,
    @Param('businessId') businessId: string,
    @Body() body: { revokeMembers?: unknown },
  ): Promise<Team> {
    this.requireJson(req);
    const user = await this.requireUser(req);
    return this.team.rotateCode(user, businessId, body?.revokeMembers === true);
  }

  @Post(':businessId/invites')
  @HttpCode(201)
  async invite(
    @Req() req: Request,
    @Param('businessId') businessId: string,
    @Body() body: { email?: unknown; role?: unknown; caja?: unknown },
  ): Promise<Team> {
    this.requireJson(req);
    const user = await this.requireUser(req);
    return this.team.invite(user, businessId, body ?? {});
  }

  @Delete(':businessId/invites/:id')
  async dropInvite(
    @Req() req: Request,
    @Param('businessId') businessId: string,
    @Param('id') id: string,
  ): Promise<Team> {
    const user = await this.requireUser(req);
    return this.team.dropInvite(user, businessId, id);
  }

  @Post(':businessId/requests/:id/accept')
  async acceptRequest(
    @Req() req: Request,
    @Param('businessId') businessId: string,
    @Param('id') id: string,
    @Body() body: { role?: unknown; caja?: unknown },
  ): Promise<Team> {
    const user = await this.requireUser(req);
    return this.team.acceptRequest(user, businessId, id, body ?? {});
  }

  @Patch(':businessId/members/:userId')
  async updateMember(
    @Req() req: Request,
    @Param('businessId') businessId: string,
    @Param('userId') userId: string,
    @Body() body: { role?: unknown; caja?: unknown },
  ): Promise<Team> {
    this.requireJson(req);
    const user = await this.requireUser(req);
    return this.team.updateMember(user, businessId, userId, body ?? {});
  }

  @Delete(':businessId/members/:userId')
  async removeMember(
    @Req() req: Request,
    @Param('businessId') businessId: string,
    @Param('userId') userId: string,
  ): Promise<Team> {
    const user = await this.requireUser(req);
    return this.team.removeMember(user, businessId, userId);
  }

  @Delete(':businessId/membership')
  @HttpCode(204)
  async leave(
    @Req() req: Request,
    @Param('businessId') businessId: string,
  ): Promise<void> {
    const user = await this.requireUser(req);
    this.team.leave(user, businessId);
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
