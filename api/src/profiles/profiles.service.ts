import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { DatabaseService } from '../database/database.service.js';
import {
  type Business,
  type BusinessRole,
  type Invitation,
  MAX_BUSINESSES,
  MAX_LOGO_BYTES,
  MAX_NAME,
  PERSONAL,
  type Profiles,
} from './profile.js';

interface BusinessRow {
  id: string;
  user_id: string;
  name: string;
  logo_type: string | null;
  code: string | null;
  created_at: number;
  updated_at: number;
}

export interface BusinessAccess {
  business: BusinessRow;
  ownerId: string;
  role: BusinessRole;
  caja: string | null;
}

const BUSINESS_COLUMNS =
  'b.id, b.user_id, b.name, b.logo_type, b.code, b.created_at, b.updated_at';
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export interface Logo {
  bytes: Buffer;
  type: string;
}

export interface BusinessInput {
  name?: unknown;
  logo?: unknown;
}

@Injectable()
export class ProfilesService {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  list(userId: string, email?: string): Profiles {
    const owned = (
      this.db
        .prepare(
          `SELECT ${BUSINESS_COLUMNS} FROM businesses b WHERE b.user_id = ? ORDER BY b.created_at`,
        )
        .all(userId) as unknown as BusinessRow[]
    ).map((row) => this.withCode(row));
    const joined = this.db
      .prepare(
        `SELECT ${BUSINESS_COLUMNS}, m.role AS member_role, m.caja AS member_caja
         FROM business_members m JOIN businesses b ON b.id = m.business_id
         WHERE m.user_id = ? ORDER BY m.created_at`,
      )
      .all(userId) as unknown as Array<
      BusinessRow & { member_role: BusinessRole; member_caja: string }
    >;
    const businesses = [
      ...owned.map((row) => toBusiness(row, 'owner', null)),
      ...joined.map((row) => toBusiness(row, row.member_role, row.member_caja)),
    ];
    const setting = this.db
      .prepare('SELECT active_profile FROM user_settings WHERE user_id = ?')
      .get(userId) as { active_profile: string } | undefined;
    const active = businesses.some((b) => b.id === setting?.active_profile)
      ? (setting?.active_profile ?? PERSONAL)
      : PERSONAL;
    return {
      active,
      businesses,
      invitations: email ? this.invitations(email) : [],
    };
  }

  invitations(email: string): Invitation[] {
    const rows = this.db
      .prepare(
        `SELECT i.id AS invite_id, i.role, i.caja, i.created_at AS invited_at, ${BUSINESS_COLUMNS},
                COALESCE(b.owner_name, 'El dueño') AS invited_by
         FROM business_invites i JOIN businesses b ON b.id = i.business_id
         WHERE i.kind = 'invite' AND i.email = ? ORDER BY i.created_at`,
      )
      .all(email.trim().toLowerCase()) as unknown as Array<
      BusinessRow & {
        invite_id: string;
        invited_at: number;
        role: Invitation['role'];
        caja: string;
        invited_by: string;
      }
    >;
    return rows.map((row) => {
      const business = toBusiness(row, row.role, row.caja);
      return {
        id: row.invite_id,
        business: { id: business.id, name: business.name, logoUrl: null },
        role: row.role,
        caja: row.caja,
        invitedBy: row.invited_by,
        createdAt: row.invited_at,
      };
    });
  }

  access(userId: string, businessId: string): BusinessAccess | null {
    const business = this.db
      .prepare(`SELECT ${BUSINESS_COLUMNS} FROM businesses b WHERE b.id = ?`)
      .get(businessId) as BusinessRow | undefined;
    if (!business) return null;
    if (business.user_id === userId) {
      return { business, ownerId: userId, role: 'owner', caja: null };
    }
    const member = this.db
      .prepare(
        'SELECT role, caja FROM business_members WHERE business_id = ? AND user_id = ?',
      )
      .get(businessId, userId) as
      { role: BusinessRole; caja: string } | undefined;
    if (!member) return null;
    return {
      business,
      ownerId: business.user_id,
      role: member.role,
      caja: member.caja,
    };
  }

  syncOwnerAccount(ownerId: string, sealed: string | null): void {
    this.db
      .prepare('UPDATE businesses SET pey_account = ? WHERE user_id = ?')
      .run(sealed, ownerId);
  }

  ownerAccount(businessId: string): string | null {
    const row = this.db
      .prepare('SELECT pey_account FROM businesses WHERE id = ?')
      .get(businessId) as { pey_account: string | null } | undefined;
    return row?.pey_account ?? null;
  }

  rememberOwner(ownerId: string, name: string, email: string): void {
    this.db
      .prepare(
        'UPDATE businesses SET owner_name = ?, owner_email = ? WHERE user_id = ?',
      )
      .run(name, email.trim().toLowerCase(), ownerId);
  }

  private withCode(row: BusinessRow): BusinessRow {
    if (row.code) return row;
    const code = this.newCode();
    this.db
      .prepare('UPDATE businesses SET code = ? WHERE id = ? AND code IS NULL')
      .run(code, row.id);
    return { ...row, code };
  }

  generateCode(): string {
    return this.newCode();
  }

  private newCode(): string {
    for (let attempt = 0; attempt < 20; attempt++) {
      const bytes = randomBytes(6);
      let code = 'NEG-';
      for (const byte of bytes)
        code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
      const taken = this.db
        .prepare('SELECT 1 FROM businesses WHERE code = ?')
        .get(code);
      if (!taken) return code;
    }
    throw new ConflictException('No pudimos jenerar el ID del negosio.');
  }

  create(userId: string, input: BusinessInput): Business {
    const name = parseName(input.name);
    const logo =
      input.logo === undefined || input.logo === null
        ? null
        : parseLogo(input.logo);
    const { n } = this.db
      .prepare('SELECT COUNT(*) AS n FROM businesses WHERE user_id = ?')
      .get(userId) as { n: number };
    if (n >= MAX_BUSINESSES) {
      throw new ConflictException(
        `Puedes tener asta ${MAX_BUSINESSES} negosios.`,
      );
    }
    const id = randomBytes(9).toString('base64url');
    const now = Date.now();
    this.db
      .prepare(
        'INSERT INTO businesses (id, user_id, name, logo, logo_type, code, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        id,
        userId,
        name,
        logo?.bytes ?? null,
        logo?.type ?? null,
        this.newCode(),
        now,
        now,
      );
    return this.get(userId, id);
  }

  update(userId: string, id: string, input: BusinessInput): Business {
    const access = this.access(userId, id);
    if (!access || access.role === 'cashier') {
      throw new NotFoundException('No encontramos ese negosio.');
    }
    const current = access.business;
    const requester = userId;
    userId = access.ownerId;
    const name =
      input.name === undefined ? current.name : parseName(input.name);
    const now = Date.now();
    if (input.logo === undefined) {
      this.db
        .prepare(
          'UPDATE businesses SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?',
        )
        .run(name, now, id, userId);
    } else {
      const logo = input.logo === null ? null : parseLogo(input.logo);
      this.db
        .prepare(
          'UPDATE businesses SET name = ?, logo = ?, logo_type = ?, updated_at = ? WHERE id = ? AND user_id = ?',
        )
        .run(name, logo?.bytes ?? null, logo?.type ?? null, now, id, userId);
    }
    return this.get(requester, id);
  }

  remove(userId: string, id: string): void {
    this.row(userId, id);
    this.db
      .prepare('DELETE FROM businesses WHERE id = ? AND user_id = ?')
      .run(id, userId);
    this.db
      .prepare('DELETE FROM business_members WHERE business_id = ?')
      .run(id);
    this.db
      .prepare('DELETE FROM business_invites WHERE business_id = ?')
      .run(id);
  }

  logo(userId: string, id: string): Logo {
    const access = this.access(userId, id);
    if (!access) throw new NotFoundException('Ese negosio no tiene logo.');
    userId = access.ownerId;
    const row = this.db
      .prepare(
        'SELECT logo, logo_type FROM businesses WHERE id = ? AND user_id = ?',
      )
      .get(id, userId) as
      { logo: Uint8Array | null; logo_type: string | null } | undefined;
    if (!row?.logo || !row.logo_type)
      throw new NotFoundException('Ese negosio no tiene logo.');
    return { bytes: Buffer.from(row.logo), type: row.logo_type };
  }

  setActive(userId: string, profile: unknown, email?: string): Profiles {
    if (typeof profile !== 'string')
      throw new BadRequestException('Elije un perfil.');
    if (profile !== PERSONAL && !this.access(userId, profile)) {
      throw new NotFoundException('No encontramos ese negosio.');
    }
    this.db
      .prepare(
        `INSERT INTO user_settings (user_id, active_profile) VALUES (?, ?)
         ON CONFLICT (user_id) DO UPDATE SET active_profile = excluded.active_profile`,
      )
      .run(userId, profile);
    return this.list(userId, email);
  }

  private get(userId: string, id: string): Business {
    const access = this.access(userId, id);
    if (!access) throw new NotFoundException('No encontramos ese negosio.');
    return toBusiness(this.withCode(access.business), access.role, access.caja);
  }

  private row(userId: string, id: string): BusinessRow {
    const row = this.db
      .prepare(
        `SELECT ${BUSINESS_COLUMNS} FROM businesses b WHERE b.id = ? AND b.user_id = ?`,
      )
      .get(id, userId) as BusinessRow | undefined;
    if (!row) throw new NotFoundException('No encontramos ese negosio.');
    return row;
  }
}

function toBusiness(
  row: BusinessRow,
  role: BusinessRole,
  caja: string | null,
): Business {
  return {
    id: row.id,
    name: row.name,
    logo: row.logo_type ? 'image' : 'dots',
    logoUrl: row.logo_type
      ? `/api/profiles/businesses/${row.id}/logo?v=${row.updated_at}`
      : null,
    createdAt: row.created_at,
    role,
    code: role === 'cashier' ? null : row.code,
    caja,
  };
}

function parseName(value: unknown): string {
  const name =
    typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  if (name.length < 2 || name.length > MAX_NAME) {
    throw new BadRequestException(
      `El nonbre debe tener de 2 a ${MAX_NAME} carateres.`,
    );
  }
  return name;
}

function parseLogo(value: unknown): Logo {
  const match =
    typeof value === 'string'
      ? /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(value)
      : null;
  if (!match)
    throw new BadRequestException(
      'El logo debe ser una imajen PNG, JPG o WebP.',
    );
  const bytes = Buffer.from(match[2], 'base64');
  if (bytes.length === 0 || bytes.length > MAX_LOGO_BYTES) {
    throw new BadRequestException(
      'El logo es muy pezado. Usa una imagen mas chica.',
    );
  }
  const type = sniff(bytes);
  if (!type || type !== match[1]) {
    throw new BadRequestException(
      'El logo debe ser una imajen PNG, JPG o WebP.',
    );
  }
  return { bytes, type };
}

function sniff(b: Buffer): string | null {
  if (
    b
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (
    b.subarray(0, 4).toString('latin1') === 'RIFF' &&
    b.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}
