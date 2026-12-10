import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { type LoyaltyDesign, STAMP_PATHS, inkFor, nextReward } from '../../core/loyalty/loyalty';

@Component({
  selector: 'app-loyalty-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="flex w-full flex-col gap-5 rounded-[28px] p-5 shadow-[0_24px_60px_-28px_rgba(11,13,12,0.55)] sm:p-6"
      [style.background]="design().color"
      [style.color]="ink()"
      role="img"
      [attr.aria-label]="label()"
    >
      <div class="flex items-center gap-3">
        @if (logoUrl(); as logo) {
          <img
            [src]="logo"
            alt=""
            class="size-11 flex-none rounded-full bg-white object-contain p-1"
          />
        } @else {
          <span
            class="flex size-11 flex-none items-center justify-center rounded-full text-lg font-bold"
            [style.background]="ink()"
            [style.color]="design().color"
            >{{ initial() }}</span
          >
        }
        <span class="flex min-w-0 flex-col">
          <span class="truncate text-[15px] font-bold">{{ design().title }}</span>
          <span class="truncate text-xs font-semibold opacity-70">{{ businessName() }}</span>
        </span>
        @if (badge()) {
          <span
            class="ml-auto flex-none rounded-full px-2.5 py-1 text-[10px] font-bold"
            [style.background]="ink()"
            [style.color]="design().color"
            >{{ badge() }}</span
          >
        }
      </div>

      <div
        class="grid gap-2.5"
        [style.grid-template-columns]="'repeat(' + columns() + ', minmax(0, 1fr))'"
      >
        @for (slot of slots(); track slot.at) {
          <span
            class="relative flex aspect-square items-center justify-center rounded-full border-2"
            [style.border-color]="ink()"
            [style.border-style]="slot.filled || slot.prize ? 'solid' : 'dashed'"
            [style.background]="slot.filled ? ink() : 'transparent'"
            [style.opacity]="slot.filled || slot.prize ? 1 : 0.55"
            [style.box-shadow]="
              slot.prize && slot.filled
                ? '0 0 0 3px ' + design().color + ', 0 0 0 5px ' + ink()
                : null
            "
            [attr.title]="slot.prize ? 'Sello ' + slot.at + ': ' + slot.prize : null"
          >
            @if (slot.filled) {
              <svg
                class="size-[55%]"
                viewBox="0 0 24 24"
                fill="none"
                [attr.stroke]="design().color"
                stroke-width="2.4"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path [attr.d]="slot.prize ? giftPath : path()" />
              </svg>
            } @else if (slot.prize) {
              <svg
                class="size-[50%]"
                viewBox="0 0 24 24"
                fill="none"
                [attr.stroke]="ink()"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path [attr.d]="giftPath" />
              </svg>
            }
            @if (slot.prize) {
              <span
                class="absolute -right-1 -bottom-1 flex size-[18px] items-center justify-center rounded-full text-[9px] font-bold"
                [style.background]="ink()"
                [style.color]="design().color"
                >{{ slot.at }}</span
              >
            }
          </span>
        }
      </div>

      <div class="flex items-center gap-3 rounded-2xl px-3 py-2.5" [style.background]="soft()">
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="text-[11px] font-bold tracking-[0.08em] uppercase opacity-70">{{
            stripLabel()
          }}</span>
          <span class="truncate text-sm font-bold">{{ stripReward() || 'Escribe el premio' }}</span>
        </span>
        <span class="flex-none text-right text-sm font-bold tabular-nums"
          >{{ current() }} de {{ design().stamps }}</span
        >
      </div>

      @if (pending().length) {
        <div class="flex flex-wrap gap-1.5">
          @for (prize of pending(); track $index) {
            <span
              class="rounded-full px-2.5 py-1 text-[11px] font-bold"
              [style.background]="ink()"
              [style.color]="design().color"
              >Por recoger: {{ prize }}</span
            >
          }
        </div>
      }

      @if (customerId() || design().terms || design().minCents > 0) {
        <div class="flex items-end justify-between gap-3 text-[11px] leading-snug opacity-75">
          <span>
            @if (design().minCents > 0) {
              Un sello por compra desde {{ money(design().minCents) }}.
            }
            {{ design().terms }}
          </span>
          @if (customerId()) {
            <span class="flex-none font-bold tracking-wide">{{ customerId() }}</span>
          }
        </div>
      }
    </div>
  `,
})
export class LoyaltyCard {
  readonly design = input.required<LoyaltyDesign>();
  readonly businessName = input('');
  readonly logoUrl = input<string | null>(null);
  readonly current = input(0);
  readonly available = input(0);
  readonly customerId = input<string | null>(null);
  readonly badge = input<string | null>(null);
  readonly pending = input<string[]>([]);

  protected readonly giftPath = STAMP_PATHS.gift;
  protected readonly ink = computed(() => inkFor(this.design().color));
  protected readonly soft = computed(() =>
    this.ink() === '#ffffff' ? 'rgba(255,255,255,0.14)' : 'rgba(11,13,12,0.08)',
  );
  protected readonly path = computed(() => STAMP_PATHS[this.design().icon]);
  protected readonly initial = computed(() => (this.businessName().trim()[0] ?? 'C').toUpperCase());
  protected readonly columns = computed(() => {
    const n = this.design().stamps;
    return n <= 6 ? n : n <= 10 ? 5 : n <= 12 ? 6 : n <= 16 ? 8 : 10;
  });
  protected readonly slots = computed(() => {
    const d = this.design();
    return Array.from({ length: d.stamps }, (_, i) => {
      const at = i + 1;
      const prize =
        at === d.stamps
          ? d.reward || 'Premio'
          : (d.rewards.find((m) => m.at === at)?.reward ?? null);
      return { at, filled: at <= this.current(), prize };
    });
  });
  private readonly next = computed(() => nextReward(this.design(), this.current()));
  protected readonly stripLabel = computed(() => {
    if (this.available() > 0 || !this.next()) return '¡Premio listo!';
    const n = this.next()!.missing;
    return `Te ${n === 1 ? 'falta 1 sello' : `faltan ${n} sellos`} para`;
  });
  protected readonly stripReward = computed(() =>
    this.available() > 0 || !this.next() ? this.design().reward : this.next()!.reward,
  );
  protected readonly label = computed(
    () =>
      `${this.design().title}: ${this.current()} de ${this.design().stamps} sellos. Premio: ${this.design().reward}`,
  );

  protected money(cents: number): string {
    return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(
      cents / 100,
    );
  }
}
