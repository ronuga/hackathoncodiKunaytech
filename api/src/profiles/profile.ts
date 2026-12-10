export interface Business {
  id: string;
  name: string;
  logo: 'dots' | 'image';
  logoUrl: string | null;
  createdAt: number;
  role: BusinessRole;
  code: string | null;
  caja: string | null;
}

export type BusinessRole = 'owner' | 'admin' | 'cashier';
export type MemberRole = Exclude<BusinessRole, 'owner'>;

export interface Invitation {
  id: string;
  business: { id: string; name: string; logoUrl: string | null };
  role: MemberRole;
  caja: string;
  invitedBy: string;
  createdAt: number;
}

export interface Profiles {
  active: string;
  businesses: Business[];
  invitations: Invitation[];
}

export const PERSONAL = 'personal';
export const MAX_BUSINESSES = 10;
export const MAX_NAME = 40;
export const MAX_LOGO_BYTES = 64 * 1024;
export const MAX_MEMBERS = 10;
