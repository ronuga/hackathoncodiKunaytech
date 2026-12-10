import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CookieOptions } from 'express';
import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from 'node:crypto';
import type { Env } from '../config/env.js';
import type { PeyAccount } from './pey-account.js';

export const PEY_COOKIE = 'cobra_pey';
const PEY_COOKIE_TTL_SECONDS = 60 * 60 * 24 * 30;
const VERIFY_TIMEOUT_MS = 6000;

export type PeyKeyCheck = 'accepted' | 'rejected' | 'unknown';

@Injectable()
export class PeyAccountService {
  private readonly logger = new Logger(PeyAccountService.name);
  private readonly key: Buffer;
  private readonly secure: boolean;
  private readonly apiUrl: string;

  constructor(config: ConfigService<Env, true>) {
    this.key = Buffer.from(
      hkdfSync(
        'sha256',
        config.get('SESSION_SECRET', { infer: true }),
        'cobra',
        'pey-account-cookie',
        32,
      ),
    );
    this.secure = config.get('NODE_ENV', { infer: true }) === 'production';
    this.apiUrl = config.get('PEY_API_URL', { infer: true });
  }

  cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: this.secure,
      sameSite: 'lax',
      path: '/api',
      maxAge: PEY_COOKIE_TTL_SECONDS * 1000,
    };
  }

  seal(userId: string, account: PeyAccount): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(userId));
    const data = Buffer.concat([
      cipher.update(JSON.stringify(account), 'utf8'),
      cipher.final(),
    ]);
    return [iv, cipher.getAuthTag(), data]
      .map((part) => part.toString('base64url'))
      .join('.');
  }

  open(userId: string, token: string | undefined): PeyAccount | null {
    if (!token) return null;
    try {
      const [iv, tag, data] = token
        .split('.')
        .map((part) => Buffer.from(part, 'base64url'));
      const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
      decipher.setAAD(Buffer.from(userId));
      decipher.setAuthTag(tag);
      const json = Buffer.concat([
        decipher.update(data),
        decipher.final(),
      ]).toString('utf8');
      return JSON.parse(json) as PeyAccount;
    } catch {
      return null;
    }
  }

  async checkKey(apiKey: string): Promise<PeyKeyCheck> {
    try {
      const res = await fetch(`${this.apiUrl}/codi/qr`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
        signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
      });
      if (res.status === 401 || res.status === 403) return 'rejected';
      if (res.status === 400 || res.status === 422) return 'accepted';
      this.logger.warn(`Pey respondio ${res.status} al rebisar una yave`);
      return 'unknown';
    } catch (err) {
      this.logger.warn(`No se pudo contactar a Pey: ${(err as Error).message}`);
      return 'unknown';
    }
  }
}
