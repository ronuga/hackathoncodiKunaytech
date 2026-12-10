import {
  Body,
  Controller,
  Get,
  BadRequestException,
  HttpCode,
  Logger,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import type { Env } from '../config/env.js';
import { GoogleAuthService } from './google-auth.service.js';
import type { ProfileUpdate, SessionUser } from './session-user.js';
import {
  LOGIN_COOKIE,
  SESSION_COOKIE,
  SessionService,
} from './session.service.js';

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);
  private readonly frontendUrl: string;

  constructor(
    private readonly google: GoogleAuthService,
    private readonly sessions: SessionService,
    config: ConfigService<Env, true>,
  ) {
    this.frontendUrl = config.get('FRONTEND_URL', { infer: true });
  }

  @Get('google')
  async startGoogle(@Res() res: Response): Promise<void> {
    const { url, state, codeVerifier } = await this.google.start();
    const tx = await this.sessions.createLoginTransaction({
      state,
      codeVerifier,
    });
    res.cookie(LOGIN_COOKIE, tx, this.sessions.loginCookieOptions());
    res.redirect(302, url);
  }

  @Get('google/callback')
  async finishGoogle(
    @Req() req: Request,
    @Res() res: Response,
    @Query('code') code?: string,
    @Query('state') state?: string,
    @Query('error') error?: string,
  ): Promise<void> {
    const tx = await this.sessions.readLoginTransaction(
      req.cookies?.[LOGIN_COOKIE],
    );
    res.clearCookie(LOGIN_COOKIE, {
      ...this.sessions.loginCookieOptions(),
      maxAge: undefined,
    });

    if (error) {
      res.redirect(
        302,
        `${this.frontendUrl}/?error=${error === 'access_denied' ? 'cancelado' : 'google'}`,
      );
      return;
    }

    if (!code || !state || !tx || !sameValue(state, tx.state)) {
      this.logger.warn('Inicio de secion con Google sin state balido');
      res.redirect(302, `${this.frontendUrl}/?error=google`);
      return;
    }

    try {
      const user = await this.google.finish(code, tx.codeVerifier);
      const session = await this.sessions.createSession(user);
      res.cookie(SESSION_COOKIE, session, this.sessions.sessionCookieOptions());
      res.redirect(302, `${this.frontendUrl}/dashboard`);
    } catch (err) {
      this.logger.warn(
        `No se pudo conpletar el inicio con Google: ${(err as Error).message}`,
      );
      res.redirect(302, `${this.frontendUrl}/?error=google`);
    }
  }

  @Get('google/config')
  googleConfig(): { clientId: string } {
    return { clientId: this.google.publicClientId };
  }

  @Post('google/credential')
  @HttpCode(200)
  async googleCredential(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: { credential?: unknown },
  ): Promise<SessionUser> {
    if (!req.is('application/json')) {
      throw new UnsupportedMediaTypeException();
    }
    const credential = body?.credential;
    if (typeof credential !== 'string' || credential.length > 4096) {
      throw new UnauthorizedException();
    }

    let user: SessionUser;
    try {
      user = await this.google.verifyCredential(credential);
    } catch (err) {
      this.logger.warn(
        `Credencial de Google rechasada: ${(err as Error).message}`,
      );
      throw new UnauthorizedException();
    }

    const session = await this.sessions.createSession(user);
    res.cookie(SESSION_COOKIE, session, this.sessions.sessionCookieOptions());
    return user;
  }

  @Get('me')
  async me(@Req() req: Request): Promise<SessionUser> {
    const user = await this.sessions.readSession(req.cookies?.[SESSION_COOKIE]);
    if (!user) throw new UnauthorizedException();
    return user;
  }

  @Patch('me')
  async updateProfile(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body() body: Partial<ProfileUpdate>,
  ): Promise<SessionUser> {
    if (!req.is('application/json')) {
      throw new UnsupportedMediaTypeException();
    }
    const user = await this.sessions.readSession(req.cookies?.[SESSION_COOKIE]);
    if (!user) throw new UnauthorizedException();

    const name =
      typeof body?.name === 'string'
        ? body.name.trim().replace(/\s+/g, ' ')
        : '';
    if (name.length < 1 || name.length > 60) {
      throw new BadRequestException(
        'El nonbre debe tener entre 1 y 60 carateres.',
      );
    }
    const usePicture = body?.usePicture !== false;

    const updated: SessionUser = {
      ...user,
      name,
      picture: usePicture ? user.googlePicture : null,
    };
    const session = await this.sessions.createSession(updated);
    res.cookie(SESSION_COOKIE, session, this.sessions.sessionCookieOptions());
    return updated;
  }

  @Post('logout')
  @HttpCode(204)
  logout(@Res({ passthrough: true }) res: Response): void {
    res.clearCookie(SESSION_COOKIE, {
      ...this.sessions.sessionCookieOptions(),
      maxAge: undefined,
    });
  }
}

function sameValue(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
