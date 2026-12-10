import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type ChargeMethod = 'qr' | 'push' | 'link';
export type ChargeStatus = 'pending' | 'paid' | 'expired' | 'canceled';

export interface PublicCharge {
  id: string;
  method: ChargeMethod;
  amount: number;
  concept: string;
  status: ChargeStatus;
  expiresAt: number | null;
  paidAt: number | null;
  qrString: string | null;
  business: { name: string; logoUrl: string | null } | null;
  tutorialAt: number | null;
}

export interface Charge extends PublicCharge {
  linkUrl: string | null;
  phoneLast4: string | null;
  customerUrl: string;
  createdAt: number;
  phone: string | null;
  numRef: string | null;
  expiration: number;
  businessId: string | null;
  customerId: string | null;
  caja: string | null;
  seller: string | null;
}

export type ChargeEventKind =
  | 'created'
  | 'whatsapp'
  | 'link_copied'
  | 'qr_image'
  | 'customer_screen'
  | 'phone_qr'
  | 'tutorial'
  | 'opened'
  | 'replaced'
  | 'regenerated'
  | 'paid'
  | 'expired'
  | 'canceled';

export type ShareKind = Extract<
  ChargeEventKind,
  'whatsapp' | 'link_copied' | 'qr_image' | 'customer_screen' | 'phone_qr' | 'tutorial'
>;

export interface ChargeEvent {
  kind: ChargeEventKind;
  detail: string | null;
  at: number;
}

export interface ChargeDetail extends Charge {
  events: ChargeEvent[];
  replaces: { id: string; method: ChargeMethod } | null;
  followedBy: string | null;
}

export interface PaymentCheck {
  paid: Charge[];
  pending: Charge[];
  from: number;
  to: number;
}

export interface PaymentQuery {
  amount: number;
  at?: string;
  ref?: string;
  business?: string;
}

export interface ChargeList {
  items: Charge[];
  totals: { paid: number; pending: number; paidToday: number; learnedThisMonth: number };
  total: number;
  nextCursor: string | null;
}

export interface ChargePageQuery {
  status?: ChargeStatus;
  profile?: string;
  limit?: number;
  cursor?: string | null;
}

export interface CurrentScreen {
  charge: PublicCharge | null;
}

export interface NewCharge {
  method: ChargeMethod;
  amount: number;
  concept: string;
  expiration: number;
  numRef?: string;
  phone?: string;
  teach?: boolean;
  replaces?: string;
  promotionId?: string;
  code?: string;
}

@Injectable({ providedIn: 'root' })
export class ChargesService {
  private readonly http = inject(HttpClient);

  create(charge: NewCharge): Promise<Charge> {
    return firstValueFrom(this.http.post<Charge>('/api/charges', charge));
  }

  get(id: string): Promise<Charge> {
    return firstValueFrom(this.http.get<Charge>(`/api/charges/${encodeURIComponent(id)}`));
  }

  cancel(id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`/api/charges/${encodeURIComponent(id)}`));
  }

  list(filters: ChargePageQuery = {}): Promise<ChargeList> {
    const params: Record<string, string> = {};
    if (filters.status) params['status'] = filters.status;
    if (filters.profile) params['profile'] = filters.profile;
    if (filters.limit) params['limit'] = String(filters.limit);
    if (filters.cursor) params['cursor'] = filters.cursor;
    return firstValueFrom(this.http.get<ChargeList>('/api/charges', { params }));
  }

  verify(query: PaymentQuery): Promise<PaymentCheck> {
    const params: Record<string, string> = { amount: String(query.amount) };
    if (query.at) params['at'] = query.at;
    if (query.ref) params['ref'] = query.ref;
    if (query.business) params['business'] = query.business;
    return firstValueFrom(this.http.get<PaymentCheck>('/api/charges/verify', { params }));
  }

  detail(id: string): Promise<ChargeDetail> {
    return firstValueFrom(
      this.http.get<ChargeDetail>(`/api/charges/${encodeURIComponent(id)}/detail`),
    );
  }

  share(id: string, kind: ShareKind, phone?: string): Promise<void> {
    return firstValueFrom(
      this.http.post<void>(`/api/charges/${encodeURIComponent(id)}/events`, { kind, phone }),
    );
  }

  regenerate(id: string): Promise<Charge> {
    return firstValueFrom(
      this.http.post<Charge>(`/api/charges/${encodeURIComponent(id)}/regenerate`, {}),
    );
  }

  screenSettings(): Promise<{ autoTutorial: boolean }> {
    return firstValueFrom(this.http.get<{ autoTutorial: boolean }>('/api/charges/screen'));
  }

  setAutoTutorial(autoTutorial: boolean): Promise<{ autoTutorial: boolean }> {
    return firstValueFrom(
      this.http.put<{ autoTutorial: boolean }>('/api/charges/screen', { autoTutorial }),
    );
  }

  public(id: string): Promise<PublicCharge> {
    return firstValueFrom(
      this.http.get<PublicCharge>(`/api/charges/${encodeURIComponent(id)}/public`),
    );
  }

  current(): Promise<CurrentScreen> {
    return firstValueFrom(this.http.get<CurrentScreen>('/api/charges/current'));
  }
}
