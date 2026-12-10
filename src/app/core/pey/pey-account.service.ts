import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface PeyAccountSummary {
  connected: boolean;
  alias?: string;
  last4?: string;
  keyHint?: string;
  verified?: boolean;
}

export interface PeyConnection {
  apiKey: string;
  alias: string;
  last4?: string;
}

@Injectable({ providedIn: 'root' })
export class PeyAccountService {
  private readonly http = inject(HttpClient);

  readonly account = signal<PeyAccountSummary | null>(null);

  async get(): Promise<PeyAccountSummary> {
    const account = await firstValueFrom(this.http.get<PeyAccountSummary>('/api/pey/account'));
    this.account.set(account);
    return account;
  }

  async connect(connection: PeyConnection): Promise<PeyAccountSummary> {
    const account = await firstValueFrom(
      this.http.put<PeyAccountSummary>('/api/pey/account', connection),
    );
    this.account.set(account);
    return account;
  }
}
