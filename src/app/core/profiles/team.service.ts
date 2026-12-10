import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { MemberRole } from './profiles.service';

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

export interface NewInvite {
  email: string;
  role: MemberRole;
  caja: string;
}

@Injectable({ providedIn: 'root' })
export class TeamService {
  private readonly http = inject(HttpClient);

  get(businessId: string): Promise<Team> {
    return firstValueFrom(this.http.get<Team>(this.url(businessId)));
  }

  invite(businessId: string, invite: NewInvite): Promise<Team> {
    return firstValueFrom(this.http.post<Team>(`${this.url(businessId)}/invites`, invite));
  }

  rotateCode(businessId: string, revokeMembers = false): Promise<Team> {
    return firstValueFrom(
      this.http.post<Team>(`${this.url(businessId)}/code/rotate`, { revokeMembers }),
    );
  }
  dropInvite(businessId: string, id: string): Promise<Team> {
    return firstValueFrom(
      this.http.delete<Team>(`${this.url(businessId)}/invites/${encodeURIComponent(id)}`),
    );
  }

  acceptRequest(
    businessId: string,
    id: string,
    body: { role?: MemberRole; caja?: string } = {},
  ): Promise<Team> {
    return firstValueFrom(
      this.http.post<Team>(
        `${this.url(businessId)}/requests/${encodeURIComponent(id)}/accept`,
        body,
      ),
    );
  }

  updateMember(
    businessId: string,
    userId: string,
    body: { role?: MemberRole; caja?: string },
  ): Promise<Team> {
    return firstValueFrom(
      this.http.patch<Team>(`${this.url(businessId)}/members/${encodeURIComponent(userId)}`, body),
    );
  }

  removeMember(businessId: string, userId: string): Promise<Team> {
    return firstValueFrom(
      this.http.delete<Team>(`${this.url(businessId)}/members/${encodeURIComponent(userId)}`),
    );
  }

  private url(businessId: string): string {
    return `/api/teams/${encodeURIComponent(businessId)}`;
  }
}
