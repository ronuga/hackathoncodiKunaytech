import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { dotsLogo } from '../../core/profiles/dots-logo';
import type { Business } from '../../core/profiles/profiles.service';

@Component({
  selector: 'app-profile-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex flex-none items-center justify-center overflow-hidden',
    '[style.width.px]': 'size()',
    '[style.height.px]': 'size()',
    '[style.border-radius.px]': 'round() ? size() : size() * 0.29',
    '[class]': "business() ? 'bg-[#f6f6f6]' : 'bg-[#dcfbee] text-forest'",
  },
  template: `
    @if (business(); as b) {
      @if (b.logoUrl) {
        <img [src]="b.logoUrl" alt="" class="size-[72%] object-contain" />
      } @else {
        <span
          class="grid grid-cols-7"
          [style.gap.px]="dot() * 0.45"
          [style.grid-auto-rows.px]="dot()"
          aria-hidden="true"
        >
          @for (on of dots(); track $index) {
            <span
              class="rounded-full"
              [style.width.px]="dot()"
              [style.height.px]="dot()"
              [style.background]="on ? '#0b0d0c' : '#dfe3e1'"
            ></span>
          }
        </span>
      }
    } @else if (user()?.picture; as src) {
      <img [src]="src" alt="" referrerpolicy="no-referrer" class="size-full object-cover" />
    } @else {
      <span class="font-bold" [style.font-size.px]="size() * 0.34">{{ initials() }}</span>
    }
  `,
})
export class ProfileBadge {
  readonly business = input<Business | null>(null);
  readonly size = input(40);
  readonly round = input(false);

  protected readonly user = inject(AuthService).user;
  protected readonly dots = computed(() => dotsLogo(this.business()?.name ?? ''));
  protected readonly dot = computed(() => Math.max(2, Math.round(this.size() / 14)));
  protected readonly initials = computed(() => {
    const parts = (this.user()?.name ?? 'Invitado').trim().split(/\s+/);
    return (
      (parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')
    ).toUpperCase();
  });
}
