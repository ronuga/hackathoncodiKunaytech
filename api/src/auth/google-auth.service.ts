import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import { randomBytes } from 'node:crypto';
import type { Env } from '../config/env.js';
import type { SessionUser } from './session-user.js';

export interface GoogleLoginStart {
  url: string;
  state: string;
  codeVerifier: string;
}

@Injectable()
export class GoogleAuthService {
  private readonly client: OAuth2Client;
  private readonly clientId: string;

  constructor(config: ConfigService<Env, true>) {
    this.clientId = config.get('GOOGLE_CLIENT_ID', { infer: true });
    this.client = new OAuth2Client({
      clientId: this.clientId,
      clientSecret: config.get('GOOGLE_CLIENT_SECRET', { infer: true }),
      redirectUri: config.get('GOOGLE_CALLBACK_URL', { infer: true }),
    });
  }

  async start(): Promise<GoogleLoginStart> {
    const state = randomBytes(32).toString('base64url');
    const { codeVerifier, codeChallenge } =
      await this.client.generateCodeVerifierAsync();

    const url = this.client.generateAuthUrl({
      access_type: 'online',
      scope: ['openid', 'email', 'profile'],
      prompt: 'select_account',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256,
    });

    return { url, state, codeVerifier };
  }

  get publicClientId(): string {
    return this.clientId;
  }

  async finish(code: string, codeVerifier: string): Promise<SessionUser> {
    const { tokens } = await this.client.getToken({ code, codeVerifier });
    if (!tokens.id_token) {
      throw new Error('Google no regreso id_token');
    }
    return this.verifyCredential(tokens.id_token);
  }

  async verifyCredential(idToken: string): Promise<SessionUser> {
    const ticket = await this.client.verifyIdToken({
      idToken,
      audience: this.clientId,
    });
    const payload = ticket.getPayload();

    if (!payload?.sub || !payload.email || payload.email_verified !== true) {
      throw new Error('La cuenta de Google no tiene un correo berificado');
    }

    return {
      id: payload.sub,
      email: payload.email,
      name: payload.name ?? payload.email,
      picture: payload.picture ?? null,
      googlePicture: payload.picture ?? null,
    };
  }
}
