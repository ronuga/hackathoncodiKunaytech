import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import type { PublicCharge } from '../../core/charges/charges.service';
import { dotsLogo } from '../../core/profiles/dots-logo';
import { PayTutorial, type TutorialScene } from '../pay-tutorial/pay-tutorial';
import { PeyCredit } from '../pey-credit/pey-credit';
import { QrCode } from '../qr-code/qr-code';

export interface ScreenClosing {
  stage: 'confirming' | 'paid';
  left: number;
  progress: number;
}

const TEACH_WAIT_MS = 2 * 60 * 1000;

@Component({
  selector: 'app-customer-charge',
  imports: [QrCode, PeyCredit, PayTutorial],
  templateUrl: './customer-charge.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-h-dvh flex-col text-ink transition-[background-color] duration-300',
    '[style.background-color]':
      "theme() === 'dark' ? '#121614' : theme() === 'mint' ? '#5ef2b6' : '#ffffff'",
    '[style.color]': "theme() === 'dark' ? '#ffffff' : null",
  },
  styles: `
    .step {
      display: flex;
      flex: none;
      align-items: center;
      justify-content: center;
      width: 36px;
      height: 36px;
      border-radius: 999px;
      background: #0b0d0c;
      color: #5ef2b6;
      font-size: 16px;
      font-weight: 800;
    }
  `,
})
export class CustomerCharge {
  readonly charge = input<PublicCharge | null>(null);
  readonly idleName = input('Cobra');
  readonly idleBusiness = input<PublicCharge['business']>(null);
  readonly mode = input<'screen' | 'phone'>('phone');
  readonly remote = input<{ chargeId: string; index: number; finished: boolean } | null>(null);
  readonly showHelp = input(true);
  readonly missing = input(false);
  readonly closing = input<ScreenClosing | null>(null);

  private readonly now = signal(Date.now());
  private handledCharge: string | null = null;

  protected readonly teaching = signal(false);
  protected readonly teachRun = signal(0);
  protected readonly scene = signal<TutorialScene | null>(null);
  protected readonly showTutorial = computed(() => {
    const charge = this.charge();
    if (this.mode() === 'screen') {
      return charge?.status === 'pending' && this.remote()?.chargeId === charge.id;
    }
    return this.teaching();
  });

  protected readonly business = computed(() =>
    this.charge() ? this.charge()!.business : this.idleBusiness(),
  );
  protected readonly title = computed(() => this.business()?.name || this.idleName());
  protected readonly dots = computed(() => dotsLogo(this.business()?.name ?? ''));
  protected readonly amount = computed(() =>
    (this.charge()?.amount ?? 0).toLocaleString('es-MX', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }),
  );
  protected readonly status = computed(() => {
    const charge = this.charge();
    if (!charge) return 'idle';
    const closing = this.mode() === 'screen' && charge.status === 'paid' ? this.closing() : null;
    if (closing) return closing.stage;
    if (charge.status === 'pending' && charge.expiresAt && this.now() >= charge.expiresAt) {
      return 'expired';
    }
    return charge.status;
  });
  protected readonly theme = computed(() => {
    const status = this.status();
    if (status === 'confirming') return 'dark';
    if (status === 'paid' && this.mode() === 'screen') return 'mint';
    return 'light';
  });
  protected readonly countdown = computed(() => {
    const expiresAt = this.charge()?.expiresAt;
    if (!expiresAt) return null;
    const left = Math.max(0, Math.ceil((expiresAt - this.now()) / 1000));
    const h = Math.floor(left / 3600);
    const m = Math.floor((left % 3600) / 60);
    const s = String(left % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  });
  protected teach(): void {
    this.teaching.set(true);
    this.teachRun.update((n) => n + 1);
  }

  protected stopTeaching(): void {
    this.teaching.set(false);
    this.scene.set(null);
  }

  protected readonly paidTime = computed(() => {
    const at = this.charge()?.paidAt;
    return at
      ? new Date(at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })
      : '';
  });

  constructor() {
    effect(() => {
      if (!this.showTutorial()) untracked(() => this.scene.set(null));
    });
    effect(() => {
      const charge = this.charge();
      untracked(() => {
        if (this.mode() === 'screen') return;
        if (!charge || charge.status !== 'pending') {
          if (charge) this.stopTeaching();
          return;
        }
        if (charge.id === this.handledCharge) return;
        this.handledCharge = charge.id;
        this.stopTeaching();
        const at = charge.tutorialAt;
        if (at && Date.now() - at < TEACH_WAIT_MS) this.teach();
      });
    });
    const timer = setInterval(() => this.now.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
}
