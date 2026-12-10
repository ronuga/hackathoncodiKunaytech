import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { AuthService } from '../../../core/auth/auth.service';
import { ChargesService, type PublicCharge } from '../../../core/charges/charges.service';
import { type ScreenMessage, screenChannel } from '../../../core/charges/customer-screen';
import { ProfilesService } from '../../../core/profiles/profiles.service';
import {
  CustomerCharge,
  type ScreenClosing,
} from '../../../shared/customer-charge/customer-charge';
import { PaidLoyalty } from '../../../shared/paid-loyalty/paid-loyalty';

const POLL_MS = 2000;
const SHOW_RESULT_MS = 30_000;
const CONFIRMING_MS = 2500;
const PAID_MS = 5000;
const PAID_LOYALTY_MS = 12_000;
const LATE_PAID_MS = 10_000;

@Component({
  selector: 'app-pantalla-cliente',
  imports: [CustomerCharge, PaidLoyalty],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block cursor-none' },
  template: `
    @if (loaded()) {
      <app-customer-charge
        mode="screen"
        [charge]="shown()"
        [idleName]="idleName()"
        [idleBusiness]="idleBusiness()"
        [remote]="remote()"
        [closing]="closing()"
      >
        @if (shown()?.status === 'paid') {
          <div paid-screen class="w-full max-w-[460px] flex-none">
            <app-paid-loyalty
              [chargeId]="shown()!.id"
              [logoUrl]="shown()?.business?.logoUrl ?? null"
              [big]="true"
              (found)="hasCard.set($event)"
            />
          </div>
        }
      </app-customer-charge>
    } @else {
      <div class="min-h-dvh bg-white"></div>
    }
  `,
})
export class PantallaCliente {
  private readonly charges = inject(ChargesService);
  protected readonly profiles = inject(ProfilesService);
  private readonly user = inject(AuthService).user;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  private readonly charge = signal<PublicCharge | null>(null);
  protected readonly loaded = signal(false);
  private readonly now = signal(Date.now());
  protected readonly hasCard = signal(false);
  protected readonly remote = signal<{ chargeId: string; index: number; finished: boolean } | null>(
    null,
  );

  protected readonly idleName = computed(
    () => this.profiles.activeBusiness()?.name ?? this.user()?.name ?? 'Cobra',
  );
  protected readonly idleBusiness = computed(() => {
    const business = this.profiles.activeBusiness();
    return business ? { name: business.name, logoUrl: business.logoUrl } : null;
  });
  private paidSeen: { id: string; at: number | null } | null = null;
  private tick: ReturnType<typeof setInterval> | undefined;

  protected readonly closing = computed<ScreenClosing | null>(() => {
    const charge = this.charge();
    const seen = this.paidSeen;
    if (charge?.status !== 'paid' || seen?.id !== charge.id || seen.at === null) return null;
    const elapsed = this.now() - seen.at;
    if (elapsed < CONFIRMING_MS) return { stage: 'confirming', left: PAID_MS / 1000, progress: 0 };
    const paidFor = elapsed - CONFIRMING_MS;
    const total = this.hasCard() ? PAID_LOYALTY_MS : PAID_MS;
    if (paidFor >= total) return null;
    return {
      stage: 'paid',
      left: Math.ceil((total - paidFor) / 1000),
      progress: Math.min(1, paidFor / total),
    };
  });

  protected readonly shown = computed(() => {
    const charge = this.charge();
    if (!charge || charge.status === 'pending') return charge;
    if (charge.status === 'paid') return this.closing() ? charge : null;
    const endedAt = charge.expiresAt ?? 0;
    return this.now() - endedAt > SHOW_RESULT_MS ? null : charge;
  });

  constructor() {
    void this.profiles.load().catch(() => undefined);

    const channel = screenChannel();
    if (channel) {
      channel.onmessage = (event: MessageEvent<ScreenMessage>) => {
        const message = event.data;
        if (message?.type === 'tutorial') {
          this.remote.set({
            chargeId: message.chargeId,
            index: message.index,
            finished: message.finished,
          });
        } else if (message?.type === 'tutorial-off') {
          this.remote.set(null);
        } else if (message?.type === 'ping') {
          channel.postMessage({ type: 'alive' } satisfies ScreenMessage);
        }
      };
      channel.postMessage({ type: 'hello' } satisfies ScreenMessage);
    }

    const alive = setInterval(
      () => channel?.postMessage({ type: 'alive' } satisfies ScreenMessage),
      2000,
    );
    const bye = () => channel?.postMessage({ type: 'bye' } satisfies ScreenMessage);
    window.addEventListener('pagehide', bye);

    inject(DestroyRef).onDestroy(() => {
      this.stopped = true;
      clearTimeout(this.timer);
      clearInterval(this.tick);
      clearInterval(alive);
      window.removeEventListener('pagehide', bye);
      bye();
      channel?.close();
    });
    void this.poll();
  }

  private async poll(): Promise<void> {
    try {
      const { charge } = await this.charges.current();
      this.notePaid(charge);
      this.charge.set(charge);
      this.loaded.set(true);
    } catch {}
    this.now.set(Date.now());
    if (!this.stopped) this.timer = setTimeout(() => void this.poll(), POLL_MS);
  }

  private notePaid(charge: PublicCharge | null): void {
    if (charge?.status !== 'paid' || this.paidSeen?.id === charge.id) return;
    const wasWaiting = this.charge()?.id === charge.id;
    const recent = Date.now() - (charge.paidAt ?? 0) < LATE_PAID_MS;
    this.paidSeen = { id: charge.id, at: wasWaiting || recent ? Date.now() : null };
    this.hasCard.set(false);
    if (this.paidSeen.at === null) return;
    clearInterval(this.tick);
    this.now.set(Date.now());
    this.tick = setInterval(() => {
      this.now.set(Date.now());
      if (!this.closing()) clearInterval(this.tick);
    }, 250);
  }
}
