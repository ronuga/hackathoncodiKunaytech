import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type CustomerSegment = 'frecuente' | 'nuevo' | 'dormido' | 'ocasional';

export interface CustomerView {
  id: string;
  name: string | null;
  bank: string | null;
  visits: number;
  spentCents: number;
  averageCents: number;
  firstAt: number;
  lastAt: number;
  everyDays: number | null;
  segment: CustomerSegment;
}

export interface CustomersOverview {
  customers: CustomerView[];
  summary: {
    count: number;
    returning: number;
    newThisMonth: number;
    sleeping: number;
    averageCents: number;
    topShare: number;
    topCount: number;
    sleepDays: number;
  };
}

export interface CustomersGroup extends CustomersOverview {
  businessId: string;
  name: string;
  logoUrl: string | null;
}

@Injectable({ providedIn: 'root' })
export class CustomersService {
  private readonly http = inject(HttpClient);

  list(businessId: string): Promise<CustomersOverview> {
    return firstValueFrom(
      this.http.get<CustomersOverview>('/api/customers', { params: { businessId } }),
    );
  }

  all(): Promise<{ groups: CustomersGroup[] }> {
    return firstValueFrom(this.http.get<{ groups: CustomersGroup[] }>('/api/customers/all'));
  }
}
