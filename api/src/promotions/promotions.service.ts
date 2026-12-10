import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { SessionUser } from '../auth/session-user.js';
import { DatabaseService } from '../database/database.service.js';
import { ProfilesService } from '../profiles/profiles.service.js';
import {
  type PromotionRow,
  PromotionsCoreService,
} from './promotions-core.service.js';
import {
  MAX_PROMOTIONS,
  type Promotion,
  describe,
  isLive,
  sanitizePromotion,
} from './promotions.js';

export interface PromotionStats {
  uses: number;
  salesCents: number;
  discountCents: number;
  customers: number;
  issued: number;
  redeemed: number;
}

export interface PromotionView extends Promotion {
  text: string;
  liveNow: boolean;
  stats: PromotionStats;
  createdAt: number;
}

@Injectable()
export class PromotionsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly profiles: ProfilesService,
    private readonly core: PromotionsCoreService,
  ) {}

  private get db() {
    return this.database.db;
  }

  overview(user: SessionUser, businessId: unknown) {
    const access = this.requireAccess(user, businessId);
    const id = access.business.id;
    const now = Date.now();
    const rows = this.db
      .prepare(
        'SELECT * FROM promotions WHERE business_id = ? AND archived = 0 ORDER BY created_at DESC',
      )
      .all(id) as unknown as PromotionRow[];
    const promotions: PromotionView[] = rows.map((row) => {
      const promo = this.core.parse(row);
      return {
        ...promo,
        text: describe(promo),
        liveNow:
          promo.active &&
          isLive(promo, now) &&
          (promo.maxUses === null ||
            this.core.usesOf(promo.id, now) < promo.maxUses),
        stats: this.stats(promo.id),
        createdAt: row.created_at,
      };
    });
    return {
      promotions,
      canEdit: access.role !== 'cashier',
    };
  }

  create(
    user: SessionUser,
    input: { businessId?: unknown; promotion?: unknown; active?: unknown },
  ) {
    const access = this.requireEditor(user, input.businessId);
    const id = access.business.id;
    const count = (
      this.db
        .prepare(
          'SELECT COUNT(*) AS n FROM promotions WHERE business_id = ? AND archived = 0',
        )
        .get(id) as { n: number }
    ).n;
    if (count >= MAX_PROMOTIONS)
      throw new BadRequestException(
        `Puedes tener asta ${MAX_PROMOTIONS} promosiones.`,
      );
    const design = sanitizePromotion(input.promotion);
    this.assertCodeFree(id, design.code, null);
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO promotions (id, business_id, data, code, active, archived, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      )
      .run(
        randomBytes(10).toString('base64url'),
        id,
        JSON.stringify(design),
        design.code,
        input.active === false ? 0 : 1,
        user.id,
        now,
        now,
      );
    return this.overview(user, id);
  }

  update(
    user: SessionUser,
    promotionId: string,
    input: { promotion?: unknown; active?: unknown },
  ) {
    const row = this.find(promotionId);
    this.requireEditor(user, row.business_id);
    const now = Date.now();
    if (input.promotion !== undefined) {
      const design = sanitizePromotion(input.promotion);
      this.assertCodeFree(row.business_id, design.code, row.id);
      this.db
        .prepare(
          'UPDATE promotions SET data = ?, code = ?, updated_at = ? WHERE id = ?',
        )
        .run(JSON.stringify(design), design.code, now, row.id);
    }
    if (typeof input.active === 'boolean')
      this.db
        .prepare(
          'UPDATE promotions SET active = ?, updated_at = ? WHERE id = ?',
        )
        .run(input.active ? 1 : 0, now, row.id);
    return this.overview(user, row.business_id);
  }

  archive(user: SessionUser, promotionId: string) {
    const row = this.find(promotionId);
    this.requireEditor(user, row.business_id);
    this.db
      .prepare(
        'UPDATE promotions SET archived = 1, active = 0, code = NULL, updated_at = ? WHERE id = ?',
      )
      .run(Date.now(), row.id);
    return this.overview(user, row.business_id);
  }

  cobrar(user: SessionUser, businessId: unknown) {
    const access = this.requireAccess(user, businessId);
    return { promotions: this.core.forCobrar(access.business.id) };
  }

  private stats(promotionId: string): PromotionStats {
    const used = this.db
      .prepare(
        `SELECT COUNT(*) AS uses, COALESCE(SUM(c.amount_cents), 0) AS sales,
                COALESCE(SUM(u.discount_cents), 0) AS discount, COUNT(DISTINCT c.customer_id) AS customers
         FROM promotion_uses u JOIN charges c ON c.id = u.charge_id
         WHERE u.promotion_id = ? AND c.status = 'paid'`,
      )
      .get(promotionId) as {
      uses: number;
      sales: number;
      discount: number;
      customers: number;
    };
    const codes = this.db
      .prepare(
        `SELECT COUNT(*) AS issued,
                SUM(CASE WHEN c.status = 'paid' THEN 1 ELSE 0 END) AS redeemed
         FROM promotion_codes k LEFT JOIN charges c ON c.id = k.used_charge_id
         WHERE k.promotion_id = ?`,
      )
      .get(promotionId) as { issued: number; redeemed: number | null };
    return {
      uses: used.uses,
      salesCents: used.sales,
      discountCents: used.discount,
      customers: used.customers,
      issued: codes.issued,
      redeemed: codes.redeemed ?? 0,
    };
  }

  private assertCodeFree(
    businessId: string,
    code: string | null,
    exceptId: string | null,
  ) {
    if (!code) return;
    const taken = this.db
      .prepare(
        'SELECT id FROM promotions WHERE business_id = ? AND code = ? AND archived = 0 AND id IS NOT ?',
      )
      .get(businessId, code, exceptId);
    if (taken)
      throw new ConflictException('Ya tienes otra promosion con ese codijo.');
  }

  private find(id: string): PromotionRow {
    const row = this.db
      .prepare('SELECT * FROM promotions WHERE id = ? AND archived = 0')
      .get(typeof id === 'string' ? id : '') as PromotionRow | undefined;
    if (!row) throw new NotFoundException('No encontramos esa promosion.');
    return row;
  }

  private requireEditor(user: SessionUser, businessId: unknown) {
    const access = this.requireAccess(user, businessId);
    if (access.role === 'cashier')
      throw new ForbiddenException(
        'Solo el dueno o un administrador puede editar promociones.',
      );
    return access;
  }

  private requireAccess(user: SessionUser, businessId: unknown) {
    if (typeof businessId !== 'string' || !businessId)
      throw new BadRequestException('Falta el negosio.');
    const access = this.profiles.access(user.id, businessId);
    if (!access)
      throw new ForbiddenException('No tienes acseso a este negosio.');
    return access;
  }
}
