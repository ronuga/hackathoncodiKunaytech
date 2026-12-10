import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { ChargesService, type PublicCharge } from '../../../core/charges/charges.service';
import { CustomerCharge } from '../../../shared/customer-charge/customer-charge';
import { PaidLoyalty } from '../../../shared/paid-loyalty/paid-loyalty';
import { RewardCouponCard } from '../../../shared/reward-coupon/reward-coupon';

const POLL_MS = 2500;

@Component({
  selector: 'app-cliente',
  imports: [CustomerCharge, PaidLoyalty, RewardCouponCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-customer-charge [charge]="charge()" [missing]="missing()">
      @if (charge()?.status === 'paid') {
        <div class="mt-4 flex w-full max-w-[380px] flex-col gap-4">
          <app-paid-loyalty [chargeId]="id" [logoUrl]="charge()?.business?.logoUrl ?? null" />
          <app-reward-coupon [chargeId]="id" />
        </div>
      }
    </app-customer-charge>
  `,
})
export class Cliente {
  private readonly charges = inject(ChargesService);
  protected readonly id = inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  protected readonly charge = signal<PublicCharge | null>(null);
  protected readonly missing = signal(false);

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.stopped = true;
      clearTimeout(this.timer);
    });
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      const charge = await this.charges.public(this.id);
      this.charge.set(charge);
      if (charge.status !== 'pending') return;
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.status === 404) {
        this.missing.set(true);
        return;
      }
    }
    if (!this.stopped) this.timer = setTimeout(() => void this.load(), POLL_MS);
  }
}
