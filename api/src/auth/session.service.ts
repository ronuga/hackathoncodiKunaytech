import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { CookieOptions } from 'express';
import type { Env } from '../config/env.js';
import type { SessionUser } from './session-user.js';

export const SESSION_COOKIE = 'cobra_session';
export const LOGIN_COOKIE = 'cobra_google_login';

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
const LOGIN_TTL_SECONDS = 60 * 10;

interface LoginTransaction {
  state: string;
  codeVerifier: string;
}

@Injectable()
export class SessionService {
  private readonly secure: boolean;

  constructor(
    private readonly jwt: JwtService,
    config: ConfigService<Env, true>,
  ) {
    this.secure = config.get('NODE_ENV', { infer: true }) === 'production';
  }

  sessionCookieOptions(): CookieOptions {
    return this.cookieOptions('/', SESSION_TTL_SECONDS);
  }

  loginCookieOptions(): CookieOptions {
    return this.cookieOptions('/api/auth', LOGIN_TTL_SECONDS);
  }

  createSession(user: SessionUser): Promise<string> {
    return this.jwt.signAsync(
      {
        name: user.name,
        email: user.email,
        googlePicture: user.googlePicture,
        usePicture: user.picture !== null,
      },
      {
        subject: user.id,
        expiresIn: SESSION_TTL_SECONDS,
        audience: 'cobra-session',
      },
    );
  }

  async readSession(token: string | undefined): Promise<SessionUser | null> {
    if (!token) return null;
    try {
      const payload = await this.jwt.verifyAsync<{
        sub: string;
        name: string;
        email: string;
        googlePicture: string | null;
        usePicture: boolean;
      }>(token, { audience: 'cobra-session' });
      return {
        id: payload.sub,
        name: payload.name,
        email: payload.email,
        googlePicture: payload.googlePicture ?? null,
        picture: payload.usePicture ? (payload.googlePicture ?? null) : null,
      };
    } catch {
      return null;
    }
  }

  createLoginTransaction(tx: LoginTransaction): Promise<string> {
    return this.jwt.signAsync(
      { ...tx },
      { expiresIn: LOGIN_TTL_SECONDS, audience: 'cobra-login' },
    );
  }

  async readLoginTransaction(
    token: string | undefined,
  ): Promise<LoginTransaction | null> {
    if (!token) return null;
    try {
      const { state, codeVerifier } =
        await this.jwt.verifyAsync<LoginTransaction>(token, {
          audience: 'cobra-login',
        });
      return { state, codeVerifier };
    } catch {
      return null;
    }
  }

  private cookieOptions(path: string, maxAgeSeconds: number): CookieOptions {
    return {
      httpOnly: true,
      secure: this.secure,
      sameSite: 'lax',
      path,
      maxAge: maxAgeSeconds * 1000,
    };
  }
}
