import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { SessionUser } from '../auth/session-user.js';
import { DatabaseService } from '../database/database.service.js';
import { ProfilesService } from '../profiles/profiles.service.js';
import {
  type LoyaltyDesign,
  type LoyaltyProgress,
  type PendingReward,
  parseDesign,
  progressOf,
  sanitizeDesign,
} from './loyalty.js';

interface ProgramRow {
  business_id: string;
  design: string;
  active: number;
  started_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface LoyaltyProgram {
  design: LoyaltyDesign;
  active: boolean;
  startedAt: number | null;
  updatedAt: number;
}

export interface PublicLoyaltyCard {
  businessName: string;
  design: LoyaltyDesign;
  customerId: string;
  current: number;
  available: number;
  counted: boolean;
  pending: PendingReward[];
  next: LoyaltyProgress['next'];
  won: string | null;
}

@Injectable()
export class LoyaltyService {
  constructor(
    private readonly database: DatabaseService,
    private readonly profiles: ProfilesService,
  ) {}

  private get db() {
    return this.database.db;
  }

  overview(user: SessionUser, businessId: unknown) {
    const access = this.requireAccess(user, businessId);
    const id = access.business.id;
    const program = this.program(id);
    return {
      program,
      canEdit: access.role !== 'cashier',
      customers: program ? this.customers(id, program) : [],
    };
  }

  save(
    user: SessionUser,
    input: { businessId?: unknown; design?: unknown; active?: unknown },
  ) {
    const access = this.requireAccess(user, input.businessId);
    if (access.role === 'cashier')
      throw new ForbiddenException(
        'Solo el dueno o un administrador puede editar la tarjeta.',
      );
    const id = access.business.id;
    const design = sanitizeDesign(input.design);
    if (!design.reward)
      throw new BadRequestException(
        'Escrive el premio que ganan tus clientes.',
      );
    const active = input.active === true;
    const now = Date.now();
    const current = this.db
      .prepare('SELECT started_at FROM loyalty_programs WHERE business_id = ?')
      .get(id) as { started_at: number | null } | undefined;
    const startedAt = current?.started_at ?? (active ? now : null);
    if (current) {
      this.db
        .prepare(
          'UPDATE loyalty_programs SET design = ?, active = ?, started_at = ?, updated_at = ? WHERE business_id = ?',
        )
        .run(JSON.stringify(design), active ? 1 : 0, startedAt, now, id);
    } else {
      this.db
        .prepare(
          `INSERT INTO loyalty_programs (business_id, design, active, started_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(id, JSON.stringify(design), active ? 1 : 0, startedAt, now, now);
    }
    return this.overview(user, id);
  }

  redeem(
    user: SessionUser,
    input: {
      businessId?: unknown;
      customerId?: unknown;
      milestone?: unknown;
      cycle?: unknown;
    },
  ) {
    const access = this.requireAccess(user, input.businessId);
    const id = access.business.id;
    const program = this.program(id);
    if (!program)
      throw new NotFoundException('Este negosio no tiene tarjeta de lealtad.');
    const customerId =
      typeof input.customerId === 'string' ? input.customerId : '';
    if (!/^CL-[A-Z0-9]{4,12}$/.test(customerId))
      throw new BadRequestException('Cliente no balido.');
    const progress = this.progress(id, program, customerId);
    let milestone: number | null = null;
    let cycle: number | null = null;
    let reward = program.design.reward;
    let used = program.design.stamps;
    if (input.milestone !== undefined && input.milestone !== null) {
      const found = progress.pending.find(
        (p) =>
          p.at === Number(input.milestone) && p.cycle === Number(input.cycle),
      );
      if (!found)
        throw new BadRequestException(
          'Ese premio no esta listo o ya se entrego.',
        );
      milestone = found.at;
      cycle = found.cycle;
      reward = found.reward;
      used = 0;
    } else if (progress.available < 1) {
      throw new BadRequestException(
        'Este cliente todabia no conpleta su tarjeta.',
      );
    }
    this.db
      .prepare(
        `INSERT INTO loyalty_redemptions (id, business_id, customer_id, stamps_used, reward, created_by, created_at, milestone, cycle)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        randomBytes(10).toString('hex'),
        id,
        customerId,
        used,
        reward,
        user.id,
        Date.now(),
        milestone,
        cycle,
      );
    return this.progress(id, program, customerId);
  }

  forCharge(chargeId: string): PublicLoyaltyCard | null {
    if (!/^[A-Za-z0-9_-]{10,40}$/.test(chargeId)) return null;
    const charge = this.db
      .prepare(
        'SELECT business_id, customer_id, status, amount_cents, paid_at FROM charges WHERE id = ?',
      )
      .get(chargeId) as
      | {
          business_id: string | null;
          customer_id: string | null;
          status: string;
          amount_cents: number;
          paid_at: number | null;
        }
      | undefined;
    if (!charge?.business_id || !charge.customer_id || charge.status !== 'paid')
      return null;
    const program = this.program(charge.business_id);
    if (!program?.active) return null;
    const business = this.db
      .prepare('SELECT name FROM businesses WHERE id = ?')
      .get(charge.business_id) as { name: string } | undefined;
    const progress = this.progress(
      charge.business_id,
      program,
      charge.customer_id,
    );
    const counted =
      charge.amount_cents >= program.design.minCents &&
      (charge.paid_at ?? 0) >= (program.startedAt ?? Infinity);
    let won: string | null = null;
    if (counted) {
      const hit = program.design.rewards.find((m) => m.at === progress.current);
      if (progress.available > 0) won = program.design.reward;
      else if (hit) won = hit.reward;
    }
    return {
      businessName: business?.name ?? '',
      design: program.design,
      customerId: charge.customer_id,
      current: progress.current,
      available: progress.available,
      counted,
      pending: progress.pending,
      next: progress.next,
      won,
    };
  }

  private program(businessId: string): LoyaltyProgram | null {
    const row = this.db
      .prepare('SELECT * FROM loyalty_programs WHERE business_id = ?')
      .get(businessId) as ProgramRow | undefined;
    if (!row) return null;
    return {
      design: parseDesign(row.design),
      active: row.active === 1,
      startedAt: row.started_at,
      updatedAt: row.updated_at,
    };
  }

  private progress(
    businessId: string,
    program: LoyaltyProgram,
    customerId: string,
  ): LoyaltyProgress {
    const earned = this.db
      .prepare(
        `SELECT COUNT(*) AS n, MAX(paid_at) AS last FROM charges
         WHERE business_id = ? AND customer_id = ? AND status = 'paid'
           AND amount_cents >= ? AND paid_at >= ?`,
      )
      .get(
        businessId,
        customerId,
        program.design.minCents,
        program.startedAt ?? Number.MAX_SAFE_INTEGER,
      ) as { n: number; last: number | null };
    const given = this.given(businessId, customerId);
    return progressOf(
      program.design,
      customerId,
      earned.n,
      given.finals,
      given.milestones,
      earned.last,
    );
  }

  private given(businessId: string, customerId: string) {
    const rows = this.db
      .prepare(
        'SELECT milestone, cycle FROM loyalty_redemptions WHERE business_id = ? AND customer_id = ?',
      )
      .all(businessId, customerId) as unknown as Array<{
      milestone: number | null;
      cycle: number | null;
    }>;
    const milestones = new Set<string>();
    let finals = 0;
    for (const row of rows) {
      if (row.milestone === null) finals++;
      else milestones.add(`${row.cycle ?? 0}:${row.milestone}`);
    }
    return { finals, milestones };
  }

  private customers(
    businessId: string,
    program: LoyaltyProgram,
  ): LoyaltyProgress[] {
    if (program.startedAt === null) return [];
    const rows = this.db
      .prepare(
        `SELECT customer_id AS id, COUNT(*) AS n, MAX(paid_at) AS last FROM charges
         WHERE business_id = ? AND customer_id IS NOT NULL AND status = 'paid'
           AND amount_cents >= ? AND paid_at >= ?
         GROUP BY customer_id ORDER BY last DESC LIMIT 200`,
      )
      .all(
        businessId,
        program.design.minCents,
        program.startedAt,
      ) as unknown as Array<{
      id: string;
      n: number;
      last: number | null;
    }>;
    return rows.map((row) => {
      const given = this.given(businessId, row.id);
      return progressOf(
        program.design,
        row.id,
        row.n,
        given.finals,
        given.milestones,
        row.last,
      );
    });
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
