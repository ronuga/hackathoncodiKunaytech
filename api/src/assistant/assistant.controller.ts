import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  HttpCode,
  Post,
  Req,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { SessionUser } from '../auth/session-user.js';
import { SESSION_COOKIE, SessionService } from '../auth/session.service.js';
import { AssistantService } from './assistant.service.js';

@Controller('assistant')
export class AssistantController {
  constructor(
    private readonly sessions: SessionService,
    private readonly assistant: AssistantService,
  ) {}

  @Get('hints')
  async hints(@Req() req: Request) {
    return this.assistant.hints(await this.requireUser(req));
  }

  @Post()
  @HttpCode(200)
  async ask(
    @Req() req: Request,
    @Body()
    body: { message?: unknown; businessId?: unknown; conversationId?: unknown },
  ) {
    if (!req.is('application/json')) throw new UnsupportedMediaTypeException();
    return this.assistant.chat(await this.requireUser(req), body ?? {});
  }

  @Get('conversations')
  async conversations(@Req() req: Request) {
    return this.assistant.conversations(await this.requireUser(req));
  }

  @Get('conversations/:id')
  async conversation(@Req() req: Request, @Param('id') id: string) {
    return this.assistant.conversation(await this.requireUser(req), id);
  }

  @Delete('conversations/:id')
  @HttpCode(204)
  async remove(@Req() req: Request, @Param('id') id: string) {
    this.assistant.remove(await this.requireUser(req), id);
  }

  @Delete('conversations')
  @HttpCode(204)
  async removeAll(@Req() req: Request) {
    this.assistant.removeAll(await this.requireUser(req));
  }

  private async requireUser(req: Request): Promise<SessionUser> {
    const user = await this.sessions.readSession(req.cookies?.[SESSION_COOKIE]);
    if (!user) throw new UnauthorizedException();
    return user;
  }
}
