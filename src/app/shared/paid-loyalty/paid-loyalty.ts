import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { LoyaltyService, type PublicLoyaltyCard } from '../../core/loyalty/loyalty';
import { LoyaltyCard } from '../loyalty-card/loyalty-card';

@Component({
  selector: 'app-paid-loyalty',
  imports: [LoyaltyCard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block w-full' },
  template: `
    @if (card(); as c) {
      <div class="flex w-full flex-col gap-2 text-left" [style.max-width.px]="maxWidth()">
        <span class="text-center font-bold" [style.font-size.px]="big() ? 22 : 14">{{
          headline()
        }}</span>
        <app-loyalty-card
          [design]="c.design"
          [businessName]="c.businessName"
          [logoUrl]="logoUrl()"
          [current]="c.current"
          [available]="c.available"
          [customerId]="c.customerId"
          [pending]="prizes()"
        />
      </div>
    }
  `,
})
export class PaidLoyalty {
  private readonly loyalty = inject(LoyaltyService);
  readonly chargeId = input.required<string>();
  readonly logoUrl = input<string | null>(null);
  readonly big = input(false);
  readonly found = output<boolean>();

  protected readonly card = signal<PublicLoyaltyCard | null>(null);
  protected readonly maxWidth = computed(() => (this.big() ? 460 : 380));
  protected readonly headline = computed(() => {
    const c = this.card();
    if (!c) return '';
    if (c.won) return `¡Ganaste: ${c.won}! Pídelo en caja.`;
    if (c.available > 0) return '¡Completaste tu tarjeta! Pide tu premio.';
    return c.counted ? '¡Sumaste un sello!' : 'Tu tarjeta de lealtad';
  });
  protected readonly prizes = computed(() => {
    const c = this.card();
    if (!c) return [];
    const list = c.pending.map((p) => p.reward);
    const i = c.won ? list.lastIndexOf(c.won) : -1;
    return i >= 0 ? list.filter((_, k) => k !== i) : list;
  });

  constructor() {
    effect(() => {
      const id = this.chargeId();
      untracked(() => void this.load(id));
    });
  }

  private async load(id: string): Promise<void> {
    try {
      const card = await this.loyalty.forCharge(id);
      if (this.chargeId() !== id) return;
      this.card.set(card);
      this.found.emit(!!card);
    } catch {
      this.found.emit(false);
    }
  }
}
