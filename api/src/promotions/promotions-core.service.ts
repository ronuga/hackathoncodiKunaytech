import { BadRequestException, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { DatabaseService } from '../database/database.service.js';
import {
  type AppliedPromotion,
  type Promotion,
  type PromotionDesign,
  amountDiscount,
  describe,
  isLive,
  normalizeCode,
} from './promotions.js';

export interface PromotionRow {
  id: string;
  business_id: string;
  data: string;
  code: string | null;
  active: number;
  archived: number;
  created_at: number;
  updated_at: number;
}

export type Channel = 'catalog' | 'cobrar';

export interface CobrarPromotion {
  id: string;
  name: string;
  kind: 'percent' | 'amount';
  percent: number;
  amountCents: number;
  minCents: number;
  access: PromotionDesign['access'];
}

export interface RewardCoupon {
  code: string;
  name: string;
  text: string;
  expiresAt: number | null;
  businessName: string;
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

@Injectable()
export class PromotionsCoreService {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  parse(row: PromotionRow): Promotion {
    return {
      ...(JSON.parse(row.data) as PromotionDesign),
      id: row.id,
      active: row.active === 1,
    };
  }

  usesOf(promotionId: string, now = Date.now()): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM promotion_uses u JOIN charges c ON c.id = u.charge_id
         WHERE u.promotion_id = ? AND (c.status = 'paid'
           OR (c.status = 'pending' AND (c.expires_at IS NULL OR c.expires_at > ?)))`,
      )
      .get(promotionId, now) as { n: number };
    return row.n;
  }

  live(businessId: string, channel: Channel, now = Date.now()): Promotion[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM promotions WHERE business_id = ? AND active = 1 AND archived = 0 ORDER BY created_at',
      )
      .all(businessId) as unknown as PromotionRow[];
    return rows
      .map((row) => this.parse(row))
      .filter(
        (p) =>
          p.channels[channel] &&
          isLive(p, now) &&
          (p.maxUses === null || this.usesOf(p.id, now) < p.maxUses),
      );
  }

  unlock(
    businessId: string,
    rawCode: unknown,
    live: Promotion[],
    now = Date.now(),
  ) {
    const code = normalizeCode(rawCode);
    const unlocked = new Map<string, string>();
    if (!code) return { code: null, unlocked };
    for (const promo of live)
      if (promo.access === 'code' && promo.code === code)
        unlocked.set(promo.id, code);
    const reward = this.db
      .prepare(
        `SELECT k.promotion_id, k.expires_at, k.used_charge_id, c.status AS used_status, c.expires_at AS used_expires
         FROM promotion_codes k LEFT JOIN charges c ON c.id = k.used_charge_id
         WHERE k.code = ? AND k.business_id = ?`,
      )
      .get(code, businessId) as
      | {
          promotion_id: string;
          expires_at: number | null;
          used_charge_id: string | null;
          used_status: string | null;
          used_expires: number | null;
        }
      | undefined;
    if (
      reward &&
      (reward.expires_at === null || reward.expires_at > now) &&
      !this.codeTaken(reward, now) &&
      live.some((p) => p.id === reward.promotion_id && p.access === 'reward')
    )
      unlocked.set(reward.promotion_id, code);
    return { code, unlocked };
  }

  private codeTaken(
    row: {
      used_charge_id: string | null;
      used_status: string | null;
      used_expires: number | null;
    },
    now: number,
  ): boolean {
    if (!row.used_charge_id) return false;
    if (row.used_status === 'paid') return true;
    return (
      row.used_status === 'pending' &&
      (row.used_expires === null || row.used_expires > now)
    );
  }

  forCobrar(businessId: string, now = Date.now()): CobrarPromotion[] {
    return this.live(businessId, 'cobrar', now)
      .filter(
        (p) =>
          p.access === 'auto' && (p.kind === 'percent' || p.kind === 'amount'),
      )
      .map((p) => ({
        id: p.id,
        name: p.name,
        kind: p.kind as 'percent' | 'amount',
        percent: p.percent,
        amountCents: p.amountCents,
        minCents: p.minCents,
        access: p.access,
      }));
  }

  forAmount(
    businessId: string,
    cents: number,
    input: { promotionId?: unknown; code?: unknown },
    now = Date.now(),
  ): { discountCents: number; applied: AppliedPromotion } {
    const live = this.live(businessId, 'cobrar', now);
    let promo: Promotion | undefined;
    let code: string | null = null;
    if (typeof input.code === 'string' && input.code.trim()) {
      const found = this.unlock(businessId, input.code, live, now);
      const id = [...found.unlocked.keys()][0];
      promo = live.find((p) => p.id === id);
      code = found.code;
      if (!promo)
        throw new BadRequestException(
          'Ese codijo no exsiste, ya se uso o no aplica ahora.',
        );
    } else {
      promo = live.find(
        (p) => p.id === input.promotionId && p.access === 'auto',
      );
      if (!promo)
        throw new BadRequestException('Esa promosion ya no esta disponible.');
    }
    const discountCents = amountDiscount(promo, cents);
    if (discountCents <= 0)
      throw new BadRequestException(
        promo.minCents > cents
          ? `Esta promosion es para cobros desde $${(promo.minCents / 100).toFixed(2)}.`
          : 'Esta promosion no aplica a este cobro.',
      );
    return {
      discountCents,
      applied: {
        id: promo.id,
        name: promo.name,
        kind: promo.kind,
        discountCents,
        code,
      },
    };
  }

  record(
    chargeId: string,
    businessId: string,
    applied: AppliedPromotion[],
    now = Date.now(),
  ): void {
    const insert = this.db.prepare(
      `INSERT OR REPLACE INTO promotion_uses (charge_id, promotion_id, business_id, discount_cents, code, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    for (const a of applied) {
      insert.run(chargeId, a.id, businessId, a.discountCents, a.code, now);
      if (a.code)
        this.db
          .prepare(
            'UPDATE promotion_codes SET used_charge_id = ? WHERE code = ? AND business_id = ?',
          )
          .run(chargeId, a.code, businessId);
    }
  }

  reward(chargeId: string, now = Date.now()): RewardCoupon | null {
    const charge = this.db
      .prepare(
        'SELECT id, business_id, business_name, customer_id, status, paid_at FROM charges WHERE id = ?',
      )
      .get(chargeId) as
      | {
          id: string;
          business_id: string | null;
          business_name: string | null;
          customer_id: string | null;
          status: string;
          paid_at: number | null;
        }
      | undefined;
    if (!charge?.business_id || !charge.customer_id || charge.status !== 'paid')
      return null;
    const issued = this.db
      .prepare('SELECT * FROM promotion_codes WHERE issued_charge_id = ?')
      .get(chargeId) as
      | { code: string; promotion_id: string; expires_at: number | null }
      | undefined;
    const row = (id: string) =>
      this.db.prepare('SELECT * FROM promotions WHERE id = ?').get(id) as
        PromotionRow | undefined;
    if (issued) {
      const found = row(issued.promotion_id);
      if (!found) return null;
      const promo = this.parse(found);
      return {
        code: issued.code,
        name: promo.name,
        text: describe(promo),
        expiresAt: issued.expires_at,
        businessName: charge.business_name ?? '',
      };
    }
    if (charge.paid_at && now - charge.paid_at > 6 * 60 * 60 * 1000)
      return null;
    const rewards = [
      ...this.live(charge.business_id, 'catalog', now),
      ...this.live(charge.business_id, 'cobrar', now),
    ].filter((p) => p.access === 'reward');
    if (!rewards.length) return null;
    const paid = (
      this.db
        .prepare(
          "SELECT COUNT(*) AS n FROM charges WHERE business_id = ? AND customer_id = ? AND status = 'paid'",
        )
        .get(charge.business_id, charge.customer_id) as { n: number }
    ).n;
    const usedReward = this.db
      .prepare(
        'SELECT promotion_id FROM promotion_uses WHERE charge_id = ? AND code IS NOT NULL',
      )
      .all(chargeId) as Array<{ promotion_id: string }>;
    const promo = rewards.find(
      (p) =>
        (p.rewardAfter === 'every' || paid === 1) &&
        !usedReward.some((u) => u.promotion_id === p.id),
    );
    if (!promo) return null;
    const code = this.newCode();
    const expiresAt = now + promo.rewardDays * 24 * 60 * 60 * 1000;
    this.db
      .prepare(
        `INSERT OR IGNORE INTO promotion_codes (code, promotion_id, business_id, customer_id, issued_charge_id, used_charge_id, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`,
      )
      .run(
        code,
        promo.id,
        charge.business_id,
        charge.customer_id,
        chargeId,
        expiresAt,
        now,
      );
    return this.reward(chargeId, now);
  }

  private newCode(): string {
    for (;;) {
      const bytes = randomBytes(6);
      const code = `VUELVE-${[...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('')}`;
      const taken = this.db
        .prepare('SELECT 1 FROM promotion_codes WHERE code = ?')
        .get(code);
      if (!taken) return code;
    }
  }
}
