import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type StampIcon = 'check' | 'star' | 'heart' | 'cup' | 'bag' | 'gift';

export interface LoyaltyMilestone {
  at: number;
  reward: string;
}

export const MAX_MILESTONES = 4;

export interface LoyaltyDesign {
  title: string;
  stamps: number;
  reward: string;
  rewards: LoyaltyMilestone[];
  minCents: number;
  color: string;
  icon: StampIcon;
  terms: string;
}

export const DEFAULT_DESIGN: LoyaltyDesign = {
  title: 'Tarjeta de lealtad',
  stamps: 10,
  reward: '',
  rewards: [],
  minCents: 0,
  color: '#5ef2b6',
  icon: 'check',
  terms: '',
};

export interface LoyaltyProgram {
  design: LoyaltyDesign;
  active: boolean;
  startedAt: number | null;
  updatedAt: number;
}

export interface PendingReward {
  at: number;
  reward: string;
  cycle: number;
}

export interface NextReward {
  at: number;
  missing: number;
  reward: string;
}

export interface LoyaltyProgress {
  customerId: string;
  earned: number;
  redeemed: number;
  current: number;
  available: number;
  pending: PendingReward[];
  next: NextReward | null;
  lastAt: number | null;
}

export interface LoyaltyOverview {
  program: LoyaltyProgram | null;
  canEdit: boolean;
  customers: LoyaltyProgress[];
}

export interface PublicLoyaltyCard {
  businessName: string;
  design: LoyaltyDesign;
  customerId: string;
  current: number;
  available: number;
  counted: boolean;
  pending: PendingReward[];
  next: NextReward | null;
  won: string | null;
}

export function nextReward(design: LoyaltyDesign, current: number): NextReward | null {
  if (current >= design.stamps) return null;
  const m = design.rewards.find((r) => r.at > current);
  const at = m?.at ?? design.stamps;
  return { at, missing: at - current, reward: m?.reward ?? design.reward };
}

export const STAMP_PATHS: Record<StampIcon, string> = {
  check: 'M5 12l5 5L20 7',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
  heart: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
  cup: 'M5 9h11v4a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10h2a2 2 0 0 1 0 4h-2M8 3v3M12 3v3',
  bag: 'M6 8h12l-1 12H7zM9 8a3 3 0 0 1 6 0',
  gift: 'M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7S9 3 7.5 4.5 12 7 12 7zM12 7s3-4 4.5-2.5S12 7 12 7z',
};

export function inkFor(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  if (!Number.isFinite(n)) return '#0b0d0c';
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#0b0d0c' : '#ffffff';
}

@Injectable({ providedIn: 'root' })
export class LoyaltyService {
  private readonly http = inject(HttpClient);

  overview(businessId: string): Promise<LoyaltyOverview> {
    return firstValueFrom(
      this.http.get<LoyaltyOverview>('/api/loyalty', { params: { businessId } }),
    );
  }

  save(businessId: string, design: LoyaltyDesign, active: boolean): Promise<LoyaltyOverview> {
    return firstValueFrom(
      this.http.put<LoyaltyOverview>('/api/loyalty', { businessId, design, active }),
    );
  }

  redeem(
    businessId: string,
    customerId: string,
    milestone?: { at: number; cycle: number },
  ): Promise<LoyaltyProgress> {
    return firstValueFrom(
      this.http.post<LoyaltyProgress>('/api/loyalty/redeem', {
        businessId,
        customerId,
        ...(milestone ? { milestone: milestone.at, cycle: milestone.cycle } : {}),
      }),
    );
  }

  async forCharge(chargeId: string): Promise<PublicLoyaltyCard | null> {
    const res = await firstValueFrom(
      this.http.get<{ card: PublicLoyaltyCard | null }>(
        `/api/loyalty/charge/${encodeURIComponent(chargeId)}`,
      ),
    );
    return res.card;
  }
}
