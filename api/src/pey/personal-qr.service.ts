import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import type { PersonalQr } from './personal-qr.js';
import { PeyQrService } from './pey-qr.service.js';

const MAX_CONCEPT = 40;

interface PersonalQrRow {
  pey_id: string;
  qr_string: string;
  concept: string;
  created_at: number;
}

@Injectable()
export class PersonalQrService {
  constructor(
    private readonly database: DatabaseService,
    private readonly pey: PeyQrService,
  ) {}

  get(userId: string): PersonalQr | null {
    const row = this.database.db
      .prepare(
        'SELECT pey_id, qr_string, concept, created_at FROM personal_qr WHERE user_id = ?',
      )
      .get(userId) as PersonalQrRow | undefined;
    return row
      ? {
          id: row.pey_id,
          qrString: row.qr_string,
          concept: row.concept,
          createdAt: row.created_at,
        }
      : null;
  }

  async ensure(
    userId: string,
    apiKey: string,
    name: string,
  ): Promise<PersonalQr> {
    const existing = this.get(userId);
    if (existing) return existing;

    const concept = conceptFor(name);
    const created = await this.pey.create(apiKey, {
      amount: 0,
      concept,
      expiration: 0,
    });
    const qr: PersonalQr = {
      id: created.id,
      qrString: created.qrString,
      concept,
      createdAt: Date.now(),
    };
    this.database.db
      .prepare(
        `INSERT INTO personal_qr (user_id, pey_id, qr_string, concept, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO NOTHING`,
      )
      .run(userId, qr.id, qr.qrString, qr.concept, qr.createdAt);
    return this.get(userId) ?? qr;
  }

  clear(userId: string): void {
    this.database.db
      .prepare('DELETE FROM personal_qr WHERE user_id = ?')
      .run(userId);
  }
}

function conceptFor(name: string): string {
  const who = name.trim().replace(/\s+/g, ' ') || 'Cobra';
  const concept = `Pago a ${who}`;
  return concept.length <= MAX_CONCEPT
    ? concept
    : `${concept.slice(0, MAX_CONCEPT - 1).trimEnd()}…`;
}
