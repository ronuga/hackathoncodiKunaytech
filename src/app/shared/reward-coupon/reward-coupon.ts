import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { PromotionsService, type RewardCoupon } from '../../core/promotions/promotions';

@Component({
  selector: 'app-reward-coupon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: block;
      width: 100%;
    }
    .ticket {
      position: relative;
      display: flex;
      flex-direction: column;
      gap: 10px;
      border-radius: 22px;
      padding: 18px 20px;
      background: #0b0d0c;
      color: #fff;
      text-align: left;
      overflow: hidden;
    }
    .ticket::before,
    .ticket::after {
      content: '';
      position: absolute;
      top: 50%;
      width: 22px;
      height: 22px;
      margin-top: -11px;
      border-radius: 50%;
      background: var(--coupon-hole, #fff);
    }
    .ticket::before {
      left: -11px;
    }
    .ticket::after {
      right: -11px;
    }
    .code {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      border: 1.5px dashed rgb(94 240 182 / 0.6);
      border-radius: 14px;
      padding: 10px 12px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 18px;
      font-weight: 700;
      letter-spacing: 0.08em;
      color: #5ef0b6;
    }
    .copy {
      cursor: pointer;
      border-radius: 999px;
      background: #5ef0b6;
      color: #0b0d0c;
      padding: 6px 12px;
      font-family: inherit;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0;
    }
  `,
  template: `
    @if (coupon(); as c) {
      <div class="ticket" role="region" aria-label="Tu premio">
        <span
          style="font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#5ef0b6"
          >Premio para tu siguiente visita</span
        >
        <strong style="font-size:18px;line-height:1.2">{{ c.text }}</strong>
        <div class="code">
          <span>{{ c.code }}</span>
          <button type="button" class="copy" (click)="copy(c.code)">
            {{ copied() ? 'Copiado' : 'Copiar' }}
          </button>
        </div>
        <span style="font-size:12px;opacity:.7">
          Muéstralo o escríbelo al pagar en {{ c.businessName || 'el negocio' }}. Un solo uso{{
            c.expiresAt ? ' · vence el ' + until(c.expiresAt) : ''
          }}.
        </span>
      </div>
    }
  `,
})
export class RewardCouponCard {
  private readonly api = inject(PromotionsService);
  readonly chargeId = input.required<string>();
  protected readonly coupon = signal<RewardCoupon | null>(null);
  protected readonly copied = signal(false);

  constructor() {
    effect(() => {
      const id = this.chargeId();
      untracked(() => void this.load(id));
    });
  }

  private async load(id: string): Promise<void> {
    try {
      const { coupon } = await this.api.reward(id);
      if (this.chargeId() === id) this.coupon.set(coupon);
    } catch {}
  }

  protected async copy(code: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(code);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 1800);
    } catch {}
  }

  protected until(at: number): string {
    return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'long' }).format(at);
  }
}
