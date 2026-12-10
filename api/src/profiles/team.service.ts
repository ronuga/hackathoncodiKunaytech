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
import { MAX_MEMBERS, type MemberRole, type Profiles } from './profile.js';
import { type BusinessAccess, ProfilesService } from './profiles.service.js';

export interface TeamMember {
  userId: string;
  name: string;
  email: string;
  role: 'owner' | MemberRole;
  caja: string | null;
  paidToday: number;
  you: boolean;
}

export interface TeamInvite {
  id: string;
  email: string;
  role: MemberRole;
  caja: string;
  createdAt: number;
}

export interface TeamRequest {
  id: string;
  email: string;
  name: string;
  createdAt: number;
}

export interface Team {
  business: { id: string; name: string; code: string; logoUrl: string | null };
  role: 'owner' | 'admin';
  members: TeamMember[];
  invites: TeamInvite[];
  requests: TeamRequest[];
  cajas: string[];
  limit: number;
  canCharge: boolean;
}

interface InviteInput {
  email?: unknown;
  role?: unknown;
  caja?: unknown;
}

const MAX_CAJA = 20;

@Injectable()
export class TeamService {
  constructor(
    private readonly database: DatabaseService,
    private readonly profiles: ProfilesService,
  ) {}

  private get db() {
    return this.database.db;
  }

  view(
    user: SessionUser,
    businessId: string,
    sealedAccount?: string | null,
  ): Team {
    const access = this.manage(user.id, businessId);
    if (access.role === 'owner') {
      this.profiles.rememberOwner(user.id, user.name, user.email);
      if (sealedAccount) this.profiles.syncOwnerAccount(user.id, sealedAccount);
    }
    const business = this.profiles
      .list(user.id)
      .businesses.find((b) => b.id === businessId);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const paid = this.db.prepare(
      `SELECT COALESCE(SUM(amount_cents), 0) AS total FROM charges
       WHERE business_id = ? AND status = 'paid' AND paid_at >= ?
         AND (created_by = ? OR (? = 1 AND created_by IS NULL))`,
    );
    const paidToday = (userId: string, isOwner: boolean) =>
      (
        paid.get(businessId, today.getTime(), userId, isOwner ? 1 : 0) as {
          total: number;
        }
      ).total / 100;

    const owner = this.db
      .prepare('SELECT owner_name, owner_email FROM businesses WHERE id = ?')
      .get(businessId) as {
      owner_name: string | null;
      owner_email: string | null;
    };
    const members: TeamMember[] = [
      {
        userId: access.ownerId,
        name: owner.owner_name ?? 'Dueño',
        email: owner.owner_email ?? '',
        role: 'owner',
        caja: null,
        paidToday: paidToday(access.ownerId, true),
        you: access.ownerId === user.id,
      },
      ...(
        this.db
          .prepare(
            `SELECT user_id, name, email, role, caja FROM business_members
             WHERE business_id = ? ORDER BY created_at`,
          )
          .all(businessId) as unknown as Array<{
          user_id: string;
          name: string;
          email: string;
          role: MemberRole;
          caja: string;
        }>
      ).map((m) => ({
        userId: m.user_id,
        name: m.name,
        email: m.email,
        role: m.role,
        caja: m.caja,
        paidToday: paidToday(m.user_id, false),
        you: m.user_id === user.id,
      })),
    ];
    const pending = this.db
      .prepare(
        `SELECT id, kind, email, name, role, caja, created_at FROM business_invites
         WHERE business_id = ? ORDER BY created_at`,
      )
      .all(businessId) as unknown as Array<{
      id: string;
      kind: 'invite' | 'request';
      email: string;
      name: string | null;
      role: MemberRole;
      caja: string;
      created_at: number;
    }>;
    const cajas = [
      ...new Set(
        [...members.map((m) => m.caja), ...pending.map((p) => p.caja)].filter(
          (c): c is string => !!c,
        ),
      ),
    ].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
    return {
      business: {
        id: businessId,
        name: access.business.name,
        code: business?.code ?? access.business.code ?? '',
        logoUrl: business?.logoUrl ?? null,
      },
      role: access.role === 'owner' ? 'owner' : 'admin',
      members,
      invites: pending
        .filter((p) => p.kind === 'invite')
        .map((p) => ({
          id: p.id,
          email: p.email,
          role: p.role,
          caja: p.caja,
          createdAt: p.created_at,
        })),
      requests: pending
        .filter((p) => p.kind === 'request')
        .map((p) => ({
          id: p.id,
          email: p.email,
          name: p.name ?? p.email,
          createdAt: p.created_at,
        })),
      cajas,
      limit: MAX_MEMBERS,
      canCharge: !!this.profiles.ownerAccount(businessId),
    };
  }

  rotateCode(
    user: SessionUser,
    businessId: string,
    revokeMembers: unknown,
  ): Team {
    const access = this.manage(user.id, businessId);
    if (access.role !== 'owner') {
      throw new ForbiddenException(
        'Solo el dueno puede rotar el ID del negosio.',
      );
    }
    const revoke = revokeMembers === true;
    const members = revoke
      ? (this.db
          .prepare('SELECT user_id FROM business_members WHERE business_id = ?')
          .all(businessId) as Array<{ user_id: string }>)
      : [];
    const code = this.profiles.generateCode();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare('UPDATE businesses SET code = ? WHERE id = ?')
        .run(code, businessId);
      if (revoke) {
        this.db
          .prepare('DELETE FROM business_members WHERE business_id = ?')
          .run(businessId);
        this.db
          .prepare('DELETE FROM business_invites WHERE business_id = ?')
          .run(businessId);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    if (revoke) {
      for (const member of members)
        this.resetActive(member.user_id, businessId);
    }
    return this.view(user, businessId);
  }

  invite(user: SessionUser, businessId: string, input: InviteInput): Team {
    const access = this.manage(user.id, businessId);
    if (access.role === 'owner') {
      this.profiles.rememberOwner(user.id, user.name, user.email);
    }
    const email = parseEmail(input.email);
    const role = parseRole(input.role);
    const caja = parseCaja(input.caja);
    if (role === 'admin' && access.role !== 'owner') {
      throw new ForbiddenException(
        'Solo el dueno puede imbitar administradores.',
      );
    }
    if (this.isOnTeam(businessId, email)) {
      throw new ConflictException('Esa persona ya esta en tu ekipo.');
    }
    const existing = this.db
      .prepare(
        'SELECT kind FROM business_invites WHERE business_id = ? AND email = ?',
      )
      .get(businessId, email) as { kind: string } | undefined;
    if (existing?.kind === 'request') {
      throw new ConflictException(
        'Esa persona ya pidio unirse: aceptala en Solicitudes.',
      );
    }
    if (existing) throw new ConflictException('Ya imbitaste a ese correo.');
    this.checkLimit(businessId);
    this.db
      .prepare(
        `INSERT INTO business_invites (id, business_id, kind, email, name, user_id, role, caja, created_by, created_at)
         VALUES (?, ?, 'invite', ?, NULL, NULL, ?, ?, ?, ?)`,
      )
      .run(newId(), businessId, email, role, caja, user.id, Date.now());
    return this.view(user, businessId);
  }

  dropInvite(user: SessionUser, businessId: string, inviteId: string): Team {
    this.manage(user.id, businessId);
    this.db
      .prepare('DELETE FROM business_invites WHERE id = ? AND business_id = ?')
      .run(inviteId, businessId);
    return this.view(user, businessId);
  }

  acceptRequest(
    user: SessionUser,
    businessId: string,
    requestId: string,
    input: { role?: unknown; caja?: unknown },
  ): Team {
    const access = this.manage(user.id, businessId);
    const request = this.db
      .prepare(
        `SELECT user_id, email, name FROM business_invites
         WHERE id = ? AND business_id = ? AND kind = 'request'`,
      )
      .get(requestId, businessId) as
      { user_id: string; email: string; name: string | null } | undefined;
    if (!request) throw new NotFoundException('Esa solisitud ya no exsiste.');
    const role = input.role === undefined ? 'cashier' : parseRole(input.role);
    if (role === 'admin' && access.role !== 'owner') {
      throw new ForbiddenException(
        'Solo el dueno puede agregar administradores.',
      );
    }
    const caja =
      input.caja === undefined
        ? this.nextCaja(businessId)
        : parseCaja(input.caja);
    this.addMember(
      businessId,
      request.user_id,
      request.email,
      request.name ?? request.email,
      role,
      caja,
    );
    this.db.prepare('DELETE FROM business_invites WHERE id = ?').run(requestId);
    return this.view(user, businessId);
  }

  updateMember(
    user: SessionUser,
    businessId: string,
    memberId: string,
    input: { role?: unknown; caja?: unknown },
  ): Team {
    const access = this.manage(user.id, businessId);
    const member = this.member(businessId, memberId);
    const role = input.role === undefined ? member.role : parseRole(input.role);
    const caja = input.caja === undefined ? member.caja : parseCaja(input.caja);
    if (
      access.role !== 'owner' &&
      (member.role === 'admin' || role === 'admin')
    ) {
      throw new ForbiddenException(
        'Solo el dueno puede canbiar a los administradores.',
      );
    }
    this.db
      .prepare(
        'UPDATE business_members SET role = ?, caja = ? WHERE business_id = ? AND user_id = ?',
      )
      .run(role, caja, businessId, memberId);
    return this.view(user, businessId);
  }

  removeMember(user: SessionUser, businessId: string, memberId: string): Team {
    const access = this.manage(user.id, businessId);
    const member = this.member(businessId, memberId);
    if (member.role === 'admin' && access.role !== 'owner') {
      throw new ForbiddenException(
        'Solo el dueno puede quitar administradores.',
      );
    }
    this.db
      .prepare(
        'DELETE FROM business_members WHERE business_id = ? AND user_id = ?',
      )
      .run(businessId, memberId);
    this.resetActive(memberId, businessId);
    return this.view(user, businessId);
  }

  leave(user: SessionUser, businessId: string): void {
    const access = this.profiles.access(user.id, businessId);
    if (!access || access.role === 'owner') {
      throw new NotFoundException('No eres parte del ekipo de ese negosio.');
    }
    this.db
      .prepare(
        'DELETE FROM business_members WHERE business_id = ? AND user_id = ?',
      )
      .run(businessId, user.id);
    this.resetActive(user.id, businessId);
  }

  join(user: SessionUser, codeInput: unknown): { business: string } {
    const code =
      typeof codeInput === 'string'
        ? codeInput.trim().toUpperCase().replace(/\s+/g, '')
        : '';
    const normalized = code.startsWith('NEG-') ? code : `NEG-${code}`;
    if (!/^NEG-[0-9A-Z]{6}$/.test(normalized)) {
      throw new BadRequestException(
        'Escrive el ID completo, por ejemplo NEG-7K4Q2X.',
      );
    }
    const business = this.db
      .prepare('SELECT id, user_id, name FROM businesses WHERE code = ?')
      .get(normalized) as
      { id: string; user_id: string; name: string } | undefined;
    if (!business)
      throw new NotFoundException('No encontramos un negosio con ese ID.');
    const access = this.profiles.access(user.id, business.id);
    if (access)
      throw new ConflictException(`Ya eres parte de ${business.name}.`);
    const email = user.email.trim().toLowerCase();
    const existing = this.db
      .prepare(
        'SELECT kind FROM business_invites WHERE business_id = ? AND email = ?',
      )
      .get(business.id, email) as { kind: string } | undefined;
    if (existing?.kind === 'invite') {
      throw new ConflictException(
        `${business.name} ya te imbito: asepta la invitacion en Perfiles.`,
      );
    }
    if (existing) {
      throw new ConflictException(
        'Ya pediste unirte. Ezpera a que te acepten.',
      );
    }
    this.checkLimit(business.id);
    this.db
      .prepare(
        `INSERT INTO business_invites (id, business_id, kind, email, name, user_id, role, caja, created_by, created_at)
         VALUES (?, ?, 'request', ?, ?, ?, 'cashier', '', ?, ?)`,
      )
      .run(
        newId(),
        business.id,
        email,
        user.name,
        user.id,
        user.id,
        Date.now(),
      );
    return { business: business.name };
  }

  acceptInvitation(user: SessionUser, inviteId: string): Profiles {
    const invite = this.invitation(user, inviteId);
    this.addMember(
      invite.business_id,
      user.id,
      user.email.trim().toLowerCase(),
      user.name,
      invite.role,
      invite.caja,
    );
    this.db.prepare('DELETE FROM business_invites WHERE id = ?').run(inviteId);
    return this.profiles.setActive(user.id, invite.business_id, user.email);
  }

  declineInvitation(user: SessionUser, inviteId: string): Profiles {
    this.invitation(user, inviteId);
    this.db.prepare('DELETE FROM business_invites WHERE id = ?').run(inviteId);
    return this.profiles.list(user.id, user.email);
  }

  private manage(userId: string, businessId: string): BusinessAccess {
    const access = this.profiles.access(userId, businessId);
    if (!access) throw new NotFoundException('No encontramos ese negosio.');
    if (access.role === 'cashier') {
      throw new ForbiddenException(
        'Solo el dueno y los administradores ven el equipo.',
      );
    }
    return access;
  }

  private invitation(user: SessionUser, inviteId: string) {
    const invite = this.db
      .prepare(
        `SELECT business_id, role, caja FROM business_invites
         WHERE id = ? AND kind = 'invite' AND email = ?`,
      )
      .get(inviteId, user.email.trim().toLowerCase()) as
      { business_id: string; role: MemberRole; caja: string } | undefined;
    if (!invite) throw new NotFoundException('Esa invitasion ya no exsiste.');
    return invite;
  }

  private member(businessId: string, memberId: string) {
    const member = this.db
      .prepare(
        'SELECT role, caja FROM business_members WHERE business_id = ? AND user_id = ?',
      )
      .get(businessId, memberId) as
      { role: MemberRole; caja: string } | undefined;
    if (!member)
      throw new NotFoundException('Esa persona no esta en el ekipo.');
    return member;
  }

  private addMember(
    businessId: string,
    userId: string,
    email: string,
    name: string,
    role: MemberRole,
    caja: string,
  ): void {
    this.db
      .prepare(
        `INSERT INTO business_members (business_id, user_id, email, name, role, caja, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (business_id, user_id) DO UPDATE SET role = excluded.role, caja = excluded.caja`,
      )
      .run(businessId, userId, email, name, role, caja, Date.now());
  }

  private isOnTeam(businessId: string, email: string): boolean {
    const owner = this.db
      .prepare('SELECT owner_email FROM businesses WHERE id = ?')
      .get(businessId) as { owner_email: string | null };
    if (owner.owner_email === email) return true;
    return !!this.db
      .prepare(
        'SELECT 1 FROM business_members WHERE business_id = ? AND email = ?',
      )
      .get(businessId, email);
  }

  private checkLimit(businessId: string): void {
    const { n } = this.db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM business_members WHERE business_id = ?)
              + (SELECT COUNT(*) FROM business_invites WHERE business_id = ?) AS n`,
      )
      .get(businessId, businessId) as { n: number };
    if (n >= MAX_MEMBERS) {
      throw new ConflictException(
        `Tu ekipo puede tener asta ${MAX_MEMBERS} personas.`,
      );
    }
  }

  private nextCaja(businessId: string): string {
    const used = this.db
      .prepare(
        `SELECT caja FROM business_members WHERE business_id = ?
         UNION SELECT caja FROM business_invites WHERE business_id = ?`,
      )
      .all(businessId, businessId) as Array<{ caja: string }>;
    let n = 1;
    const names = new Set(used.map((u) => u.caja));
    while (names.has(`Caja ${n}`)) n++;
    return `Caja ${n}`;
  }

  private resetActive(userId: string, businessId: string): void {
    this.db
      .prepare(
        "UPDATE user_settings SET active_profile = 'personal' WHERE user_id = ? AND active_profile = ?",
      )
      .run(userId, businessId);
  }
}

function newId(): string {
  return randomBytes(12).toString('base64url');
}

function parseEmail(value: unknown): string {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BadRequestException('Escrive un correo balido.');
  }
  return email;
}

function parseRole(value: unknown): MemberRole {
  if (value === 'cashier' || value === 'admin') return value;
  throw new BadRequestException('Elije si es cajero o administrador.');
}

function parseCaja(value: unknown): string {
  const caja =
    typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (caja.length < 1 || caja.length > MAX_CAJA) {
    throw new BadRequestException(
      `Ponle nonbre a la caja (maximo ${MAX_CAJA} carateres).`,
    );
  }
  return caja;
}
