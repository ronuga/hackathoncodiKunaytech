import { PromotionsCoreService } from '../promotions/promotions-core.service.js';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes } from 'node:crypto';
import type { Env } from '../config/env.js';
import { DatabaseService } from '../database/database.service.js';
import { PeyAccountService } from '../pey/pey-account.service.js';
import type { PeyAccount } from '../pey/pey-account.js';
import {
  PeyQrService,
  type PayerInfo,
  type QrStatus,
} from '../pey/pey-qr.service.js';
import { ProfilesService } from '../profiles/profiles.service.js';
import { PERSONAL, type Profiles } from '../profiles/profile.js';
import type {
  Charge,
  ChargeDetail,
  ChargeEvent,
  ChargeEventKind,
  ChargeList,
  ChargeMethod,
  PaymentCheck,
  ChargeStatus,
  PublicCharge,
} from './charge.js';

const MAX_AMOUNT = 999_999.99;
const MAX_EXPIRATION = 60 * 60 * 24 * 30;
export const MAX_CONCEPT = 40;
const PUSH_DEFAULT_EXPIRATION = 60 * 60 * 24;
const CHECK_EVERY_MS = 2500;
const CURRENT_WINDOW_MS = 12 * 60 * 60 * 1000;

export interface NewCharge {
  method?: unknown;
  amount?: unknown;
  concept?: unknown;
  expiration?: unknown;
  numRef?: unknown;
  phone?: unknown;
  teach?: unknown;
  replaces?: unknown;
  promotionId?: unknown;
  code?: unknown;
}

interface Row {
  id: string;
  user_id: string;
  method: ChargeMethod;
  pey_id: string;
  qr_string: string | null;
  link_url: string | null;
  phone_last4: string | null;
  amount_cents: number;
  concept: string;
  business_id: string | null;
  business_name: string | null;
  status: ChargeStatus;
  expires_at: number | null;
  paid_at: number | null;
  checked_at: number;
  pey_account: string | null;
  created_at: number;
  tutorial_at: number | null;
  phone: string | null;
  num_ref: string | null;
  expiration: number;
  replaced_by: string | null;
  customer_id: string | null;
  created_by: string | null;
  caja: string | null;
}

const SHARE_KINDS = new Set<string>([
  'whatsapp',
  'link_copied',
  'qr_image',
  'customer_screen',
  'phone_qr',
  'tutorial',
]);
const STATUSES = new Set<string>(['pending', 'paid', 'expired', 'canceled']);
const PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const TOTALS_EVERY_MS = 20_000;
const MAX_TOTALS_CACHED = 500;

interface StatusTotals {
  count: number;
  cents: number;
  paidToday: number;
}

interface ProfileTotals {
  byStatus: Record<ChargeStatus, StatusTotals>;
  learned: number;
}

interface PageCursor {
  at: number;
  id: string;
}
const VERIFY_WINDOW_MS = 15 * 60 * 1000;
const VERIFY_REFRESH = 5;
const LIST_REFRESH = 10;
const OPENED_EVERY_MS = 10 * 60 * 1000;
const CUSTOMER_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

@Injectable()
export class ChargesService {
  private readonly logger = new Logger(ChargesService.name);
  private readonly customerUrl: string;
  private readonly returnUrl: string;
  private readonly loyaltySecret: string;
  private readonly totalsCache = new Map<
    string,
    { at: number; totals: ProfileTotals }
  >();

  constructor(
    private readonly database: DatabaseService,
    private readonly pey: PeyQrService,
    private readonly accounts: PeyAccountService,
    private readonly profiles: ProfilesService,
    config: ConfigService<Env, true>,
    private readonly promotions: PromotionsCoreService,
  ) {
    this.customerUrl = config.get('CUSTOMER_URL', { infer: true });
    this.returnUrl = config.get('PAY_RETURN_URL', { infer: true });
    this.loyaltySecret = config.get('LOYALTY_SECRET', { infer: true });
  }

  private get db() {
    return this.database.db;
  }

  async create(
    userId: string,
    ownAccount: PeyAccount | null,
    input: NewCharge,
    businessId?: string | null,
  ): Promise<Charge> {
    const method = parseMethod(input.method);
    let amount = parseAmount(input.amount);
    const concept = parseConcept(input.concept);
    const numRef = parseNumRef(input.numRef);
    let expiration = parseExpiration(input.expiration);

    const profiles = this.profiles.list(userId);
    const wanted = businessId === undefined ? profiles.active : businessId;
    const business = profiles.businesses.find((b) => b.id === wanted) ?? null;
    const access = business ? this.profiles.access(userId, business.id) : null;
    const teamCharge = !!access && access.role !== 'owner';
    const chargeOwner = teamCharge && access ? access.ownerId : userId;
    let account: PeyAccount | null;
    if (teamCharge && business) {
      account = this.accounts.open(
        chargeOwner,
        this.profiles.ownerAccount(business.id) ?? undefined,
      );
      if (!account) {
        throw new BadRequestException({
          code: 'team_pey_missing',
          message: `El dueno de ${business.name} tiene que habrir Cobra con su cuenta Pey conectada para que su ekipo pueda cobrar.`,
        });
      }
    } else {
      account = ownAccount;
      if (!account) {
        throw new BadRequestException({
          code: 'pey_missing',
          message: 'Conecta tu cuenta Pey para poder covrar.',
        });
      }
      this.profiles.syncOwnerAccount(
        userId,
        this.accounts.seal(userId, account),
      );
    }
    let deal: ReturnType<PromotionsCoreService['forAmount']> | null = null;
    if (
      (typeof input.promotionId === 'string' && input.promotionId) ||
      (typeof input.code === 'string' && input.code.trim())
    ) {
      if (!business)
        throw new BadRequestException(
          'Las promosiones son de un negosio: cambia a tu negocio para usarlas.',
        );
      const cents = Math.round(amount * 100);
      deal = this.promotions.forAmount(business.id, cents, input);
      amount = (cents - deal.discountCents) / 100;
    }
    const shownConcept = concept || business?.name || 'Cobro con Cobra';
    const id = randomBytes(16).toString('base64url');
    const now = Date.now();

    let peyId: string;
    let qrString: string | null = null;
    let linkUrl: string | null = null;
    let phoneLast4: string | null = null;
    let fullPhone: string | null = null;

    if (method === 'qr') {
      const qr = await this.pey.create(account.apiKey, {
        amount,
        concept: shownConcept,
        expiration,
        numRef,
      });
      peyId = qr.id;
      qrString = qr.qrString;
    } else if (method === 'push') {
      const phone = parsePhone(input.phone, true) as string;
      if (expiration === 0) expiration = PUSH_DEFAULT_EXPIRATION;
      const push = await this.pey.push(account.apiKey, {
        amount,
        concept: shownConcept,
        expiration,
        numRef,
        phoneNumber: phone,
      });
      peyId = push.transactionId;
      phoneLast4 = phone.slice(-4);
      fullPhone = phone;
    } else {
      const phone = parsePhone(input.phone, false);
      expiration = 0;
      const link = await this.pey.createLink(account.apiKey, {
        amount,
        concept: shownConcept,
        clientReferenceId: id,
        successUrl: this.returnUrl,
        backUrl: this.returnUrl,
      });
      peyId = link.id;
      linkUrl = link.url;
      phoneLast4 = phone ? phone.slice(-4) : null;
      fullPhone = phone;
    }

    this.db
      .prepare(
        `INSERT INTO charges (id, user_id, method, pey_id, qr_string, link_url, phone_last4, amount_cents,
           concept, business_id, business_name, status, expires_at, pey_account, created_at,
           phone, num_ref, expiration, created_by, caja)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        chargeOwner,
        method,
        peyId,
        qrString,
        linkUrl,
        phoneLast4,
        Math.round(amount * 100),
        shownConcept,
        business?.id ?? null,
        business?.name ?? null,
        expiration > 0 ? now + expiration * 1000 : null,
        this.accounts.seal(chargeOwner, account),
        now,
        fullPhone,
        numRef ?? null,
        expiration,
        userId,
        teamCharge && access ? access.caja : null,
      );
    this.event(id, 'created', method === 'push' ? fullPhone : null, now);
    if (deal && business)
      this.promotions.record(id, business.id, [deal.applied], now);

    if (typeof input.replaces === 'string') {
      this.replace(userId, input.replaces, id);
    }
    if (input.teach === true) {
      this.db
        .prepare('UPDATE charges SET tutorial_at = ? WHERE id = ?')
        .run(now, id);
    }
    this.totalsCache.clear();
    return this.owned(this.row(id) as Row);
  }

  private canSee(userId: string, row: Row): boolean {
    if (row.user_id === userId || row.created_by === userId) return true;
    if (!row.business_id) return false;
    return this.profiles.access(userId, row.business_id)?.role === 'admin';
  }

  async get(userId: string, id: string): Promise<Charge> {
    const row = this.row(id);
    if (!row || !this.canSee(userId, row))
      throw new NotFoundException('No encontramos ese covro.');
    return this.owned(await this.refresh(row));
  }

  async public(id: string): Promise<PublicCharge> {
    const row = this.row(id);
    if (!row) throw new NotFoundException('Este cobro no exsiste.');
    const fresh = await this.refresh(row);
    this.noteOpened(fresh);
    return this.toPublic(fresh);
  }

  async current(userId: string): Promise<PublicCharge | null> {
    const row = this.db
      .prepare(
        `SELECT * FROM charges
         WHERE (created_by = ? OR (created_by IS NULL AND user_id = ?)) AND created_at > ?
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(userId, userId, Date.now() - CURRENT_WINDOW_MS) as Row | undefined;
    if (!row || row.status === 'canceled') return null;
    return this.toPublic(await this.refresh(row));
  }

  cancel(userId: string, id: string): void {
    const row = this.row(id);
    if (!row || !this.canSee(userId, row)) return;
    const result = this.db
      .prepare(
        "UPDATE charges SET status = 'canceled', pey_account = NULL WHERE id = ? AND status = 'pending'",
      )
      .run(id);
    if (Number(result.changes) > 0) this.event(id, 'canceled');
    this.totalsCache.clear();
  }

  async list(
    userId: string,
    filters: {
      status?: unknown;
      profile?: unknown;
      limit?: unknown;
      cursor?: unknown;
    },
  ): Promise<ChargeList> {
    const status = statusOf(filters.status);
    const profile = typeof filters.profile === 'string' ? filters.profile : '';
    const limit = pageSize(filters.limit);
    const cursor = cursorOf(filters.cursor);
    this.expireDue(userId);

    const where = [
      `(user_id = ? OR created_by = ?
        OR business_id IN (
          SELECT business_id FROM business_members WHERE user_id = ? AND role = 'admin'
        ))`,
      'replaced_by IS NULL',
    ];
    const params: Array<string | number> = [userId, userId, userId];
    if (status) {
      where.push('status = ?');
      params.push(status);
    }
    if (profile === PERSONAL) {
      where.push('business_id IS NULL');
    } else if (profile) {
      where.push('business_id = ?');
      params.push(profile);
    }
    if (cursor) {
      where.push('(created_at, id) < (?, ?)');
      params.push(cursor.at, cursor.id);
    }

    const rows = this.db
      .prepare(
        `SELECT * FROM charges WHERE ${where.join(' AND ')}
         ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .all(...params, limit + 1) as unknown as Row[];

    let checked = 0;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row.status !== 'pending') continue;
      const due = row.expires_at !== null && Date.now() >= row.expires_at;
      if (due || checked < LIST_REFRESH) {
        if (!due) checked++;
        rows[i] = await this.refresh(row);
      }
    }

    const page = rows.slice(0, limit);
    const last = rows.length > limit ? page[page.length - 1] : undefined;
    const totals = this.profileTotals(userId, profile);
    const profiles = new Map<string, Profiles>();
    return {
      items: page.map((row) => this.owned(row, profiles)),
      totals: {
        paid: totals.byStatus.paid.cents / 100,
        pending: totals.byStatus.pending.cents / 100,
        paidToday: totals.byStatus.paid.paidToday / 100,
        learnedThisMonth: totals.learned,
      },
      total: status
        ? totals.byStatus[status].count
        : allStatuses(totals.byStatus).reduce(
            (total, one) => total + one.count,
            0,
          ),
      nextCursor: last ? encodeCursor(last.created_at, last.id) : null,
    };
  }

  private profileTotals(userId: string, profile: string): ProfileTotals {
    const key = `${userId}\u0000${profile}`;
    const now = Date.now();
    const cached = this.totalsCache.get(key);
    if (cached && now - cached.at < TOTALS_EVERY_MS) return cached.totals;
    const totals = this.sumTotals(userId, profile);
    if (this.totalsCache.size >= MAX_TOTALS_CACHED) this.totalsCache.clear();
    this.totalsCache.set(key, { at: now, totals });
    return totals;
  }

  private visibleTo(userId: string): Array<[string, Array<string | number>]> {
    const arms: Array<[string, Array<string | number>]> = [
      ['user_id = ?', [userId]],
      ['created_by = ? AND user_id <> ?', [userId, userId]],
    ];
    const businesses = this.adminBusinesses(userId);
    if (businesses.length) {
      arms.push([
        `business_id IN (${businesses.map(() => '?').join(', ')})
         AND user_id <> ? AND COALESCE(created_by, '') <> ?`,
        [...businesses, userId, userId],
      ]);
    }
    return arms;
  }

  private expireDue(userId: string): void {
    const now = Date.now();
    for (const [where, params] of this.visibleTo(userId)) {
      const rows = this.db
        .prepare(
          `SELECT * FROM charges WHERE ${where} AND replaced_by IS NULL
             AND status = 'pending' AND expires_at <= ?`,
        )
        .all(...params, now) as unknown as Row[];
      for (const row of rows) this.finish(row, 'expired', null);
    }
  }

  private sumTotals(userId: string, profile: string): ProfileTotals {
    const current = new Date();
    const today = new Date(
      current.getFullYear(),
      current.getMonth(),
      current.getDate(),
    ).getTime();
    const month = new Date(
      current.getFullYear(),
      current.getMonth(),
      1,
    ).getTime();
    const byStatus: Record<ChargeStatus, StatusTotals> = {
      pending: { count: 0, cents: 0, paidToday: 0 },
      paid: { count: 0, cents: 0, paidToday: 0 },
      expired: { count: 0, cents: 0, paidToday: 0 },
      canceled: { count: 0, cents: 0, paidToday: 0 },
    };

    for (const [where, params] of this.visibleTo(userId)) {
      const args: Array<string | number> = [today, ...params];
      let sql = `SELECT status, COUNT(*) AS n, SUM(amount_cents) AS cents,
           SUM(CASE WHEN status = 'paid' AND paid_at >= ? THEN amount_cents ELSE 0 END) AS paid_today
         FROM charges WHERE ${where} AND replaced_by IS NULL`;
      if (profile === PERSONAL) {
        sql += ' AND business_id IS NULL';
      } else if (profile) {
        sql += ' AND business_id = ?';
        args.push(profile);
      }
      const rows = this.db
        .prepare(`${sql} GROUP BY status`)
        .all(...args) as Array<{
        status: ChargeStatus;
        n: number;
        cents: number;
        paid_today: number;
      }>;
      for (const row of rows) {
        const totals = byStatus[row.status];
        if (!totals) continue;
        totals.count += row.n;
        totals.cents += row.cents ?? 0;
        totals.paidToday += row.paid_today ?? 0;
      }
    }

    return { byStatus, learned: this.learnedThisMonth(userId, month) };
  }

  private adminBusinesses(userId: string): string[] {
    return (
      this.db
        .prepare(
          "SELECT business_id FROM business_members WHERE user_id = ? AND role = 'admin'",
        )
        .all(userId) as Array<{ business_id: string }>
    ).map((row) => row.business_id);
  }

  private learnedThisMonth(userId: string, monthStart: number): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(DISTINCT COALESCE(c.phone, c.id)) AS total
         FROM (
           SELECT id FROM charges WHERE user_id = ? AND tutorial_at >= ?
           UNION
           SELECT charge_id FROM charge_events WHERE kind = 'tutorial' AND created_at >= ?
         ) taught
         JOIN charges c ON c.id = taught.id
         WHERE c.user_id = ?`,
      )
      .get(userId, monthStart, monthStart, userId) as { total: number };
    return row.total;
  }

  async verify(
    userId: string,
    input: {
      amount?: unknown;
      business?: unknown;
      at?: unknown;
      ref?: unknown;
    },
  ): Promise<PaymentCheck> {
    const amount = parseAmount(
      typeof input.amount === 'string' ? Number(input.amount) : input.amount,
    );
    const now = Date.now();
    let from = now - 24 * 60 * 60 * 1000;
    let to = now;
    if (typeof input.at === 'string' && input.at) {
      const match = /^(\d{1,2}):(\d{2})$/.exec(input.at.trim());
      if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) {
        throw new BadRequestException('Escrive la ora asi: 19:40.');
      }
      const at = new Date();
      at.setHours(Number(match[1]), Number(match[2]), 0, 0);
      if (at.getTime() > now + 5 * 60 * 1000) at.setDate(at.getDate() - 1);
      from = at.getTime() - VERIFY_WINDOW_MS;
      to = at.getTime() + VERIFY_WINDOW_MS;
    }
    const ref = typeof input.ref === 'string' ? input.ref.trim() : '';
    const business = typeof input.business === 'string' ? input.business : '';

    const rows = (
      this.db
        .prepare(
          `SELECT * FROM charges
           WHERE amount_cents = ? AND created_at >= ? AND replaced_by IS NULL
             AND status IN ('paid', 'pending')
           ORDER BY created_at DESC LIMIT 50`,
        )
        .all(
          Math.round(amount * 100),
          from - 24 * 60 * 60 * 1000,
        ) as unknown as Row[]
    )
      .filter((row) => this.canSee(userId, row))
      .filter(
        (row) =>
          !business ||
          (business === 'personal'
            ? row.business_id === null
            : row.business_id === business),
      )
      .filter((row) => !ref || row.num_ref === ref);

    let checked = 0;
    for (let i = 0; i < rows.length && checked < VERIFY_REFRESH; i++) {
      if (rows[i].status !== 'pending') continue;
      checked++;
      rows[i] = await this.refresh({ ...rows[i], checked_at: 0 });
    }

    const paid = rows
      .filter((row) => row.status === 'paid' && row.paid_at !== null)
      .filter(
        (row) =>
          (row.paid_at as number) >= from && (row.paid_at as number) <= to,
      )
      .sort((a, b) => (b.paid_at ?? 0) - (a.paid_at ?? 0))
      .map((row) => this.owned(row));
    const pending = rows
      .filter((row) => row.status === 'pending')
      .map((row) => this.owned(row));
    return { paid, pending, from, to };
  }

  async detail(userId: string, id: string): Promise<ChargeDetail> {
    const charge = await this.get(userId, id);
    const events = this.db
      .prepare(
        'SELECT kind, detail, created_at AS at FROM charge_events WHERE charge_id = ? ORDER BY created_at, id',
      )
      .all(id) as unknown as ChargeEvent[];
    const replaced = this.db
      .prepare('SELECT id, method FROM charges WHERE replaced_by = ?')
      .get(id) as ChargeDetail['replaces'] | undefined;
    const row = this.row(id) as Row;
    const followedBy =
      row.replaced_by ??
      events.filter((e) => e.kind === 'regenerated').at(-1)?.detail ??
      null;
    return {
      ...charge,
      events: events.map((e) => ({ ...e })),
      replaces: replaced ? { ...replaced } : null,
      followedBy,
    };
  }

  share(userId: string, id: string, kind: unknown, phone: unknown): void {
    const row = this.row(id);
    if (!row || !this.canSee(userId, row)) {
      throw new NotFoundException('No encontramos ese covro.');
    }
    if (typeof kind !== 'string' || !SHARE_KINDS.has(kind)) {
      throw new BadRequestException('No savemos que se iso con el cobro.');
    }
    const detail = kind === 'whatsapp' ? parsePhone(phone, false) : null;
    if (detail && !row.phone) {
      this.db
        .prepare('UPDATE charges SET phone = ?, phone_last4 = ? WHERE id = ?')
        .run(detail, detail.slice(-4), id);
    }
    this.event(id, kind as ChargeEventKind, detail);
  }

  async regenerate(
    userId: string,
    account: PeyAccount | null,
    id: string,
  ): Promise<Charge> {
    const old = this.row(id);
    if (!old || !this.canSee(userId, old)) {
      throw new NotFoundException('No encontramos ese covro.');
    }
    const fresh = await this.refresh(old);
    if (fresh.status === 'paid') {
      throw new BadRequestException('Este cobro ya esta pagado.');
    }
    if (fresh.status === 'pending') {
      throw new BadRequestException(
        'Este cobro sigue vijente: puedes mostrarlo otra vez.',
      );
    }
    const charge = await this.create(
      userId,
      account,
      {
        method: fresh.method,
        amount: fresh.amount_cents / 100,
        concept: fresh.concept,
        expiration: fresh.expiration,
        numRef: fresh.num_ref ?? undefined,
        phone: fresh.phone ?? undefined,
      },
      fresh.business_id,
    );
    this.event(id, 'regenerated', charge.id);
    return charge;
  }

  private replace(userId: string, id: string, by: string): void {
    const old = this.row(id);
    if (!old || !this.canSee(userId, old)) return;
    const result = this.db
      .prepare(
        "UPDATE charges SET status = 'canceled', pey_account = NULL, replaced_by = ? WHERE id = ? AND status = 'pending'",
      )
      .run(by, id);
    if (Number(result.changes) > 0) this.event(id, 'replaced', by);
    this.totalsCache.clear();
  }

  private noteOpened(row: Row): void {
    if (row.status !== 'pending') return;
    const recent = this.db
      .prepare(
        "SELECT 1 FROM charge_events WHERE charge_id = ? AND kind = 'opened' AND created_at > ?",
      )
      .get(row.id, Date.now() - OPENED_EVERY_MS);
    if (!recent) this.event(row.id, 'opened');
  }

  private event(
    chargeId: string,
    kind: ChargeEventKind,
    detail: string | null = null,
    at = Date.now(),
  ): void {
    this.db
      .prepare(
        'INSERT INTO charge_events (charge_id, kind, detail, created_at) VALUES (?, ?, ?, ?)',
      )
      .run(chargeId, kind, detail, at);
  }

  autoTutorial(userId: string): boolean {
    const row = this.db
      .prepare('SELECT auto_tutorial FROM user_settings WHERE user_id = ?')
      .get(userId) as { auto_tutorial: number } | undefined;
    return row?.auto_tutorial === 1;
  }

  setAutoTutorial(userId: string, value: unknown): boolean {
    if (typeof value !== 'boolean') {
      throw new BadRequestException('autoTutorial debe ser si o no.');
    }
    this.db
      .prepare(
        `INSERT INTO user_settings (user_id, auto_tutorial) VALUES (?, ?)
         ON CONFLICT (user_id) DO UPDATE SET auto_tutorial = excluded.auto_tutorial`,
      )
      .run(userId, value ? 1 : 0);
    return value;
  }

  logo(id: string) {
    const row = this.row(id);
    if (!row?.business_id) throw new NotFoundException();
    return this.profiles.logo(row.user_id, row.business_id);
  }

  private row(id: string): Row | undefined {
    if (!/^[A-Za-z0-9_-]{10,64}$/.test(id)) return undefined;
    return this.db.prepare('SELECT * FROM charges WHERE id = ?').get(id) as
      Row | undefined;
  }

  private async refresh(row: Row): Promise<Row> {
    if (row.status !== 'pending') return row;
    const now = Date.now();
    if (row.expires_at && now >= row.expires_at) {
      return this.finish(row, 'expired', null);
    }
    if (now - row.checked_at < CHECK_EVERY_MS || !row.pey_account) return row;

    const account = this.accounts.open(row.user_id, row.pey_account);
    if (!account) return row;
    this.db
      .prepare('UPDATE charges SET checked_at = ? WHERE id = ?')
      .run(now, row.id);
    row.checked_at = now;

    let status: QrStatus;
    try {
      status =
        row.method === 'qr'
          ? await this.pey.status(account.apiKey, row.pey_id)
          : row.method === 'push'
            ? await this.pey.transaction(account.apiKey, row.pey_id)
            : await this.pey.linkStatus(account.apiKey, row.pey_id);
    } catch (err) {
      this.logger.warn(
        `No se pudo rebisar el cobro ${row.id}: ${(err as Error).message}`,
      );
      return row;
    }
    return status.status === 'paid'
      ? this.finish(row, 'paid', status.paidAt ?? now, status.payer ?? null)
      : row;
  }

  private finish(
    row: Row,
    status: ChargeStatus,
    paidAt: number | null,
    payer: PayerInfo | null = null,
  ): Row {
    const result = this.db
      .prepare(
        "UPDATE charges SET status = ?, paid_at = ?, pey_account = NULL WHERE id = ? AND status = 'pending'",
      )
      .run(status, paidAt, row.id);
    if (Number(result.changes) > 0) {
      if (status === 'paid' && payer) {
        try {
          const customerId = this.recordCustomer(
            row.user_id,
            payer,
            row.amount_cents,
            paidAt ?? Date.now(),
          );
          this.db
            .prepare('UPDATE charges SET customer_id = ? WHERE id = ?')
            .run(customerId, row.id);
        } catch (err) {
          this.logger.warn(
            `No se pudo indentificar al cliente del cobro ${row.id}: ${(err as Error).message}`,
          );
        }
      }
      const at = status === 'paid' ? paidAt : row.expires_at;
      this.event(row.id, status as ChargeEventKind, null, at ?? Date.now());
      this.totalsCache.clear();
    }
    return this.row(row.id) as Row;
  }

  private recordCustomer(
    userId: string,
    payer: PayerInfo,
    amountCents: number,
    at: number,
  ): string {
    const payerHash = createHmac('sha256', this.loyaltySecret)
      .update(`${userId}:${payer.clabe}`)
      .digest('hex');

    const existing = this.db
      .prepare('SELECT id FROM customers WHERE user_id = ? AND payer_hash = ?')
      .get(userId, payerHash) as { id: string } | undefined;
    if (existing) {
      this.db
        .prepare(
          'UPDATE customers SET last_seen_at = ?, visits = visits + 1, spent_cents = spent_cents + ? WHERE id = ?',
        )
        .run(at, amountCents, existing.id);
      return existing.id;
    }

    for (let attempt = 0; attempt < 5; attempt++) {
      const id = customerCode();
      const result = this.db
        .prepare(
          `INSERT OR IGNORE INTO customers
             (id, user_id, payer_hash, bank_code, account_type, created_at, last_seen_at, visits, spent_cents)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        )
        .run(
          id,
          userId,
          payerHash,
          payer.bankCode,
          payer.accountType,
          at,
          at,
          amountCents,
        );
      if (Number(result.changes) > 0) return id;

      const raced = this.db
        .prepare(
          'SELECT id FROM customers WHERE user_id = ? AND payer_hash = ?',
        )
        .get(userId, payerHash) as { id: string } | undefined;
      if (raced) return raced.id;
    }
    throw new Error('No pudimos jenerar un ID de cliente.');
  }

  private toPublic(row: Row, cache?: Map<string, Profiles>): PublicCharge {
    let business: PublicCharge['business'] = null;
    if (row.business_id) {
      const current = this.profilesOf(row.user_id, cache).businesses.find(
        (b) => b.id === row.business_id,
      );
      business = {
        name: current?.name ?? row.business_name ?? '',
        logoUrl: current?.logoUrl
          ? `/api/charges/${row.id}/logo?${current.logoUrl.split('?')[1] ?? ''}`
          : null,
      };
    }
    return {
      id: row.id,
      method: row.method,
      amount: row.amount_cents / 100,
      concept: row.concept,
      status: row.status,
      expiresAt: row.expires_at,
      paidAt: row.paid_at,
      qrString: row.method === 'qr' ? row.qr_string : null,
      business,
      tutorialAt: row.tutorial_at,
    };
  }

  private profilesOf(userId: string, cache?: Map<string, Profiles>): Profiles {
    if (!cache) return this.profiles.list(userId);
    const found = cache.get(userId);
    if (found) return found;
    const loaded = this.profiles.list(userId);
    cache.set(userId, loaded);
    return loaded;
  }

  private owned(row: Row, cache?: Map<string, Profiles>): Charge {
    return {
      ...this.toPublic(row, cache),
      linkUrl: row.link_url,
      phoneLast4: row.phone_last4,
      customerUrl: `${this.customerUrl}/cliente/${row.id}`,
      phone: row.phone,
      numRef: row.num_ref,
      expiration: row.expiration,
      businessId: row.business_id,
      customerId: row.customer_id,
      createdAt: row.created_at,
      caja: row.caja,
      seller: this.seller(row),
    };
  }

  private seller(row: Row): string | null {
    if (!row.created_by || row.created_by === row.user_id || !row.business_id) {
      return null;
    }
    const member = this.db
      .prepare(
        'SELECT name FROM business_members WHERE business_id = ? AND user_id = ?',
      )
      .get(row.business_id, row.created_by) as { name: string } | undefined;
    return member?.name ?? 'Alguien del equipo';
  }
}

function parseMethod(value: unknown): ChargeMethod {
  if (value === undefined) return 'qr';
  if (value === 'qr' || value === 'push' || value === 'link') return value;
  throw new BadRequestException(
    'Elije como cobrar: QR, a su selular o por WhatsApp.',
  );
}

function parseAmount(amount: unknown): number {
  if (
    typeof amount !== 'number' ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount > MAX_AMOUNT ||
    Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6
  ) {
    throw new BadRequestException(
      'Escrive un monto entre $0.01 y $999,999.99.',
    );
  }
  return Math.round(amount * 100) / 100;
}

function parseConcept(value: unknown): string {
  return cutConcept(typeof value === 'string' ? value : '');
}

export function cutConcept(text: string): string {
  const concept = text.trim().replace(/\s+/g, ' ');
  if (concept.length <= MAX_CONCEPT) return concept;
  const head = concept
    .slice(0, MAX_CONCEPT - 1)
    .trimEnd()
    .replace(/[\s:·,.;-]+$/u, '');
  return `${head}…`;
}

function parseExpiration(value: unknown): number {
  const expiration = value ?? 0;
  if (
    typeof expiration !== 'number' ||
    !Number.isInteger(expiration) ||
    (expiration !== 0 && (expiration < 360 || expiration > MAX_EXPIRATION))
  ) {
    throw new BadRequestException(
      'El vensimiento debe ser de 6 minutos a 30 dias.',
    );
  }
  return expiration;
}

function parseNumRef(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !/^\d{1,7}$/.test(value)) {
    throw new BadRequestException('La referencia son solo numeros, hasta 7.');
  }
  return value;
}

function parsePhone(value: unknown, required: boolean): string | null {
  if (value === undefined || value === null || value === '') {
    if (required)
      throw new BadRequestException(
        'Escrive el selular del cliente (10 digitos).',
      );
    return null;
  }
  let digits = typeof value === 'string' ? value.replace(/[\s()+-]/g, '') : '';
  if (/^52\d{10}$/.test(digits)) digits = digits.slice(2);
  if (!/^\d{10}$/.test(digits)) {
    throw new BadRequestException('El selular debe tener 10 dijitos.');
  }
  return digits;
}

function customerCode(): string {
  const bytes = randomBytes(6);
  let code = '';
  for (const byte of bytes)
    code += CUSTOMER_ALPHABET[byte % CUSTOMER_ALPHABET.length];
  return `CL-${code}`;
}

function pageSize(value: unknown): number {
  if (value === undefined || value === null || value === '') return PAGE_SIZE;
  const size = Number(value);
  if (!Number.isFinite(size)) return PAGE_SIZE;
  return Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(size)));
}

function statusOf(value: unknown): ChargeStatus | '' {
  return typeof value === 'string' && STATUSES.has(value)
    ? (value as ChargeStatus)
    : '';
}

function cursorOf(value: unknown): PageCursor | null {
  if (value === undefined || value === null || value === '') return null;
  const cursor = typeof value === 'string' ? decodeCursor(value) : null;
  if (!cursor) {
    throw new BadRequestException(
      'Esa pajina ya no exsiste. Vuelve a abrir Movimientos.',
    );
  }
  return cursor;
}

function encodeCursor(at: number, id: string): string {
  return Buffer.from(`${at}:${id}`).toString('base64url');
}

function decodeCursor(value: string): PageCursor | null {
  const text = Buffer.from(value, 'base64url').toString('utf8');
  const separator = text.indexOf(':');
  if (separator <= 0) return null;
  const at = Number(text.slice(0, separator));
  const id = text.slice(separator + 1);
  if (!Number.isSafeInteger(at) || at < 0) return null;
  if (!id || id.length > 64) return null;
  return { at, id };
}

function allStatuses(
  byStatus: Record<ChargeStatus, StatusTotals>,
): StatusTotals[] {
  return [byStatus.paid, byStatus.pending, byStatus.expired, byStatus.canceled];
}
