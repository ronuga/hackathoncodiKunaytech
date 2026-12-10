import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { METHOD_LABEL, money, when } from '../../../core/charges/charge-format';
import { ChargesService, type PaymentCheck } from '../../../core/charges/charges.service';
import { ProfilesService } from '../../../core/profiles/profiles.service';
import { VoiceService } from '../../../core/voice/voice.service';

@Component({
  selector: 'app-verificar',
  imports: [RouterLink],
  templateUrl: './verificar.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Verificar {
  private readonly charges = inject(ChargesService);
  private readonly profiles = inject(ProfilesService);
  private readonly voice = inject(VoiceService);

  protected readonly money = money;
  protected readonly when = when;
  protected readonly methodLabel = METHOD_LABEL;

  protected readonly businessId = toSignal(
    inject(ActivatedRoute).queryParamMap.pipe(map((p) => p.get('negocio'))),
    { initialValue: null },
  );
  protected readonly business = computed(() => {
    const id = this.businessId();
    return id ? (this.profiles.businesses().find((b) => b.id === id) ?? null) : null;
  });
  protected readonly back = computed(() =>
    this.businessId() ? ['/negocios', this.businessId(), 'inicio'] : ['/dashboard'],
  );

  protected readonly amount = signal('');
  protected readonly at = signal('');
  protected readonly ref = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly result = signal<PaymentCheck | null>(null);
  protected readonly checked = signal(0);

  protected readonly amountValue = computed(() => Number(this.amount() || '0'));
  protected readonly canCheck = computed(() => this.amountValue() > 0 && !this.busy());
  protected readonly match = computed(() => this.result()?.paid[0] ?? null);
  constructor() {
    void this.profiles.load().catch(() => undefined);
  }

  protected onAmount(event: Event): void {
    const input = event.target as HTMLInputElement;
    let value = input.value.replace(/[^0-9.]/g, '');
    const dot = value.indexOf('.');
    if (dot >= 0)
      value =
        value.slice(0, dot + 1) +
        value
          .slice(dot + 1)
          .replace(/\./g, '')
          .slice(0, 2);
    value = value.slice(0, 10);
    input.value = value;
    this.amount.set(value);
    this.result.set(null);
    this.error.set('');
  }

  protected onAt(event: Event): void {
    this.at.set((event.target as HTMLInputElement).value);
    this.result.set(null);
  }

  protected onRef(event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = input.value.replace(/\D/g, '').slice(0, 7);
    input.value = value;
    this.ref.set(value);
    this.result.set(null);
  }

  protected async check(): Promise<void> {
    if (!this.canCheck()) return;
    this.busy.set(true);
    this.error.set('');
    const amount = Math.round(this.amountValue() * 100) / 100;
    try {
      const result = await this.charges.verify({
        amount,
        at: this.at() || undefined,
        ref: this.ref() || undefined,
        business: this.businessId() ?? undefined,
      });
      this.checked.set(amount);
      this.result.set(result);
      this.voice.announce(
        result.paid.length ? `Sí llegó, ${spoken(amount)}.` : 'Ese pago no ha llegado a tu cuenta.',
      );
    } catch (err) {
      this.error.set(messageFrom(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected reset(): void {
    this.result.set(null);
    this.amount.set('');
    this.at.set('');
    this.ref.set('');
  }
}

function spoken(amount: number): string {
  const pesos = Math.floor(amount);
  const cents = Math.round((amount - pesos) * 100);
  const base = `${pesos.toLocaleString('es-MX')} ${pesos === 1 ? 'peso' : 'pesos'}`;
  return cents ? `${base} con ${cents} centavos` : base;
}

function messageFrom(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { message?: unknown } | null;
    if (typeof body?.message === 'string') return body.message;
    if (err.status === 0) return 'Sin conecsion. Rebisa tu internet e intenta de nuevo.';
  }
  return 'No pudimos rebisar el pago. Intenta de nuevo.';
}
