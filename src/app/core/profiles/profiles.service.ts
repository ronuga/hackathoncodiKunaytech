import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../auth/auth.service';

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

export const ROLE_LABEL: Record<BusinessRole, string> = {
  owner: 'Dueño',
  admin: 'Administrador',
  cashier: 'Cajero',
};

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

export interface BusinessDraft {
  name: string;
  logo?: string | null;
}

export const PERSONAL = 'personal';

@Injectable({ providedIn: 'root' })
export class ProfilesService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  readonly profiles = signal<Profiles | null>(null);
  readonly businesses = computed(() => this.profiles()?.businesses ?? []);
  readonly invitations = computed(() => this.profiles()?.invitations ?? []);
  readonly activeId = computed(() => this.profiles()?.active ?? PERSONAL);
  readonly activeBusiness = computed(
    () => this.businesses().find((b) => b.id === this.activeId()) ?? null,
  );

  private loading: Promise<Profiles> | null = null;

  load(force = false): Promise<Profiles> {
    const current = this.profiles();
    if (current && !force) return Promise.resolve(current);
    if (!this.auth.user()) {
      const empty: Profiles = { active: PERSONAL, businesses: [], invitations: [] };
      this.profiles.set(empty);
      return Promise.resolve(empty);
    }
    this.loading ??= firstValueFrom(this.http.get<Profiles>('/api/profiles'))
      .then((profiles) => {
        this.profiles.set(profiles);
        return profiles;
      })
      .finally(() => (this.loading = null));
    return this.loading;
  }

  async setActive(id: string): Promise<void> {
    const previous = this.profiles();
    if (previous) this.profiles.set({ ...previous, active: id });
    try {
      this.profiles.set(
        await firstValueFrom(this.http.put<Profiles>('/api/profiles/active', { id })),
      );
    } catch (err) {
      this.profiles.set(previous);
      throw err;
    }
  }

  async create(draft: BusinessDraft): Promise<Business> {
    const business = await firstValueFrom(
      this.http.post<Business>('/api/profiles/businesses', draft),
    );
    await this.load(true);
    return business;
  }

  async update(id: string, draft: BusinessDraft): Promise<Business> {
    const business = await firstValueFrom(
      this.http.patch<Business>(`/api/profiles/businesses/${encodeURIComponent(id)}`, draft),
    );
    await this.load(true);
    return business;
  }

  async remove(id: string): Promise<void> {
    await firstValueFrom(
      this.http.delete<void>(`/api/profiles/businesses/${encodeURIComponent(id)}`),
    );
    await this.load(true);
  }

  join(code: string): Promise<{ business: string }> {
    return firstValueFrom(this.http.post<{ business: string }>('/api/teams/join', { code }));
  }

  async acceptInvitation(id: string): Promise<Profiles> {
    const profiles = await firstValueFrom(
      this.http.post<Profiles>(`/api/teams/invitations/${encodeURIComponent(id)}/accept`, {}),
    );
    this.profiles.set(profiles);
    return profiles;
  }

  async declineInvitation(id: string): Promise<void> {
    this.profiles.set(
      await firstValueFrom(
        this.http.delete<Profiles>(`/api/teams/invitations/${encodeURIComponent(id)}`),
      ),
    );
  }

  clear(): void {
    this.profiles.set(null);
  }
}
