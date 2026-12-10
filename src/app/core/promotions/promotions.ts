import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type PromotionKind = 'percent' | 'amount' | 'nxm' | 'price' | 'shipping';
export type PromotionAccess = 'auto' | 'code' | 'reward';

export interface PromotionDesign {
  name: string;
  kind: PromotionKind;
  percent: number;
  amountCents: number;
  buy: number;
  pay: number;
  scope: 'all' | 'products';
  targets: string[];
  minCents: number;
  access: PromotionAccess;
  code: string | null;
  rewardAfter: 'first' | 'every';
  rewardDays: number;
  channels: { catalog: boolean; cobrar: boolean };
  schedule: { days: number[]; from: string | null; to: string | null };
  startsAt: number | null;
  endsAt: number | null;
  maxUses: number | null;
}

export interface PromotionView extends PromotionDesign {
  id: string;
  active: boolean;
  text: string;
  liveNow: boolean;
  createdAt: number;
  stats: {
    uses: number;
    salesCents: number;
    discountCents: number;
    customers: number;
    issued: number;
    redeemed: number;
  };
}

export interface PromotionsOverview {
  promotions: PromotionView[];
  canEdit: boolean;
}

export interface CobrarPromotion {
  id: string;
  name: string;
  kind: 'percent' | 'amount';
  percent: number;
  amountCents: number;
  minCents: number;
  access: PromotionAccess;
}

export interface RewardCoupon {
  code: string;
  name: string;
  text: string;
  expiresAt: number | null;
  businessName: string;
}

export const DAY_LABELS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

export function emptyPromotion(): PromotionDesign {
  return {
    name: '',
    kind: 'percent',
    percent: 10,
    amountCents: 5000,
    buy: 2,
    pay: 1,
    scope: 'all',
    targets: [],
    minCents: 0,
    access: 'auto',
    code: null,
    rewardAfter: 'first',
    rewardDays: 30,
    channels: { catalog: false, cobrar: true },
    schedule: { days: [], from: null, to: null },
    startsAt: null,
    endsAt: null,
    maxUses: null,
  };
}

export function cobrarDiscount(promo: CobrarPromotion, cents: number): number {
  if (cents < promo.minCents) return 0;
  if (promo.kind === 'percent') return Math.round((cents * promo.percent) / 100);
  return Math.min(promo.amountCents, cents - 1);
}

export function scheduleText(schedule: PromotionDesign['schedule']): string {
  const days = schedule.days.length ? schedule.days.map((d) => DAY_LABELS[d]).join(', ') : '';
  const hour = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'a.m.' : 'p.m.'}`;
  };
  const hours = schedule.from && schedule.to ? `${hour(schedule.from)} a ${hour(schedule.to)}` : '';
  return [days, hours].filter(Boolean).join(' · ');
}

@Injectable({ providedIn: 'root' })
export class PromotionsService {
  private readonly http = inject(HttpClient);

  overview(businessId: string): Promise<PromotionsOverview> {
    return firstValueFrom(
      this.http.get<PromotionsOverview>('/api/promotions', { params: { businessId } }),
    );
  }

  create(
    businessId: string,
    promotion: PromotionDesign,
    active = true,
  ): Promise<PromotionsOverview> {
    return firstValueFrom(
      this.http.post<PromotionsOverview>('/api/promotions', { businessId, promotion, active }),
    );
  }

  update(
    id: string,
    change: { promotion?: PromotionDesign; active?: boolean },
  ): Promise<PromotionsOverview> {
    return firstValueFrom(
      this.http.put<PromotionsOverview>(`/api/promotions/${encodeURIComponent(id)}`, change),
    );
  }

  archive(id: string): Promise<PromotionsOverview> {
    return firstValueFrom(
      this.http.delete<PromotionsOverview>(`/api/promotions/${encodeURIComponent(id)}`),
    );
  }

  cobrar(businessId: string): Promise<{ promotions: CobrarPromotion[] }> {
    return firstValueFrom(
      this.http.get<{ promotions: CobrarPromotion[] }>('/api/promotions/cobrar', {
        params: { businessId },
      }),
    );
  }

  reward(chargeId: string): Promise<{ coupon: RewardCoupon | null }> {
    return firstValueFrom(
      this.http.get<{ coupon: RewardCoupon | null }>(
        `/api/promotions/reward/${encodeURIComponent(chargeId)}`,
      ),
    );
  }
}
