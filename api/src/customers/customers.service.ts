import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { SessionUser } from '../auth/session-user.js';
import { DatabaseService } from '../database/database.service.js';
import { ProfilesService } from '../profiles/profiles.service.js';
import {
  BANKS,
  type CustomerSegment,
  DAY,
  SLEEP_DAYS,
  segmentOf,
} from './customers.js';

export interface CustomerView {
  id: string;
  name: string | null;
  bank: string | null;
  visits: number;
  spentCents: number;
  averageCents: number;
  firstAt: number;
  lastAt: number;
  everyDays: number | null;
  segment: CustomerSegment;
}

@Injectable()
export class CustomersService {
  constructor(
    private readonly database: DatabaseService,
    private readonly profiles: ProfilesService,
  ) {}

  private get db() {
    return this.database.db;
  }

  all(user: SessionUser, now = Date.now()) {
    const businesses = this.profiles
      .list(user.id)
      .businesses.filter((b) => b.role !== 'cashier');
    return {
      groups: businesses.map((b) => ({
        businessId: b.id,
        name: b.name,
        logoUrl: b.logoUrl,
        ...this.list(user, b.id, now),
      })),
    };
  }

  list(user: SessionUser, businessId: unknown, now = Date.now()) {
    if (typeof businessId !== 'string' || !businessId)
      throw new BadRequestException('Falta el negosio.');
    const access = this.profiles.access(user.id, businessId);
    if (!access)
      throw new ForbiddenException('No tienes acseso a este negosio.');
    if (access.role === 'cashier')
      throw new ForbiddenException(
        'Solo el dueno o un administrador puede ver a los clientes.',
      );
    const id = access.business.id;
    const rows = this.db
      .prepare(
        `SELECT c.customer_id AS id, COUNT(*) AS visits, SUM(c.amount_cents) AS spent,
                MIN(c.paid_at) AS first_at, MAX(c.paid_at) AS last_at, k.bank_code AS bank_code,
                (SELECT o.customer_name FROM orders o JOIN charges x ON x.id = o.charge_id
                  WHERE x.customer_id = c.customer_id AND o.business_id = c.business_id
                  ORDER BY o.created_at DESC LIMIT 1) AS name
         FROM charges c LEFT JOIN customers k ON k.id = c.customer_id
         WHERE c.business_id = ? AND c.customer_id IS NOT NULL AND c.status = 'paid'
           AND c.paid_at IS NOT NULL
         GROUP BY c.customer_id
         ORDER BY spent DESC
         LIMIT 1000`,
      )
      .all(id) as Array<{
      id: string;
      visits: number;
      spent: number;
      first_at: number;
      last_at: number;
      bank_code: number | null;
      name: string | null;
    }>;
    const customers: CustomerView[] = rows.map((r) => ({
      id: r.id,
      name: r.name?.trim() || null,
      bank: r.bank_code !== null ? (BANKS[r.bank_code] ?? null) : null,
      visits: r.visits,
      spentCents: r.spent,
      averageCents: Math.round(r.spent / r.visits),
      firstAt: r.first_at,
      lastAt: r.last_at,
      everyDays:
        r.visits > 1
          ? Math.max(
              1,
              Math.round((r.last_at - r.first_at) / DAY / (r.visits - 1)),
            )
          : null,
      segment: segmentOf(r.visits, r.first_at, r.last_at, now),
    }));

    const total = customers.reduce((s, c) => s + c.spentCents, 0);
    const visits = customers.reduce((s, c) => s + c.visits, 0);
    const monthAgo = now - 30 * DAY;
    const top = Math.max(1, Math.ceil(customers.length * 0.2));
    const topSpent = customers
      .slice(0, top)
      .reduce((s, c) => s + c.spentCents, 0);
    return {
      customers,
      summary: {
        count: customers.length,
        returning: customers.filter((c) => c.visits > 1).length,
        newThisMonth: customers.filter((c) => c.firstAt >= monthAgo).length,
        sleeping: customers.filter((c) => c.segment === 'dormido').length,
        averageCents: visits ? Math.round(total / visits) : 0,
        topShare: total ? Math.round((topSpent / total) * 100) : 0,
        topCount: customers.length ? top : 0,
        sleepDays: SLEEP_DAYS,
      },
    };
  }
}
