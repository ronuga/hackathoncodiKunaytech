import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { PeyAccountService, PeyAccountSummary } from '../../../core/pey/pey-account.service';
import { ConfettiService } from '../../../shared/confetti/confetti.service';

const ALIASES = ['Principal', 'Personal', 'Ahorro'] as const;

@Component({
  selector: 'app-cuenta',
  styleUrl: './cuenta.scss',
  templateUrl: './cuenta.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Cuenta {
  private readonly pey = inject(PeyAccountService);
  private readonly router = inject(Router);
  private readonly confetti = inject(ConfettiService);

  protected readonly aliases = ALIASES;
  protected readonly apiKey = signal('');
  protected readonly showKey = signal(false);
  protected readonly last4 = signal('');
  protected readonly alias = signal<string>(ALIASES[0]);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly current = signal<PeyAccountSummary | null>(null);

  protected readonly keyFormatOk = computed(() => {
    const key = this.apiKey().trim();
    return key.length >= 12 && key.length <= 512 && !/\s/.test(key);
  });
  protected readonly last4Ok = computed(() => {
    const digits = this.last4();
    return digits === '' || /^\d{4}$/.test(digits);
  });
  protected readonly keepingCurrent = computed(
    () => this.current()?.connected === true && this.apiKey().trim() === '',
  );
  protected readonly bankLabel = computed(() =>
    this.last4() ? `${this.alias()} ••${this.last4()}` : this.alias(),
  );

  constructor() {
    void this.pey
      .get()
      .then((account) => {
        this.current.set(account);
        if (account.connected) {
          if (account.alias) this.alias.set(account.alias);
          if (account.last4) this.last4.set(account.last4);
        }
      })
      .catch(() => this.current.set(null));
  }

  protected onKey(event: Event): void {
    this.apiKey.set((event.target as HTMLInputElement).value);
    this.error.set(null);
  }

  protected onLast4(event: Event): void {
    const input = event.target as HTMLInputElement;
    const digits = input.value.replace(/\D/g, '').slice(0, 4);
    input.value = digits;
    this.last4.set(digits);
    this.error.set(null);
  }

  protected pickAlias(alias: string): void {
    this.alias.set(alias);
  }

  protected toggleKey(): void {
    this.showKey.update((value) => !value);
  }

  protected async connect(): Promise<void> {
    if (this.saving()) return;

    if (this.keepingCurrent()) {
      await this.router.navigate(['/dashboard']);
      return;
    }
    if (!this.keyFormatOk()) {
      this.error.set('Pega la yave conpleta, tal como aparece en tu portal de Pey.');
      return;
    }
    if (!this.last4Ok()) {
      this.error.set('Escrive los ultimos 4 dijitos de tu cuenta, o dejalo vacio.');
      return;
    }

    const last4 = this.last4();
    const firstTime = this.current()?.connected !== true;
    this.saving.set(true);
    try {
      await this.pey.connect({
        apiKey: this.apiKey().trim(),
        alias: this.alias(),
        ...(last4 ? { last4 } : {}),
      });
      if (firstTime) this.confetti.launch();
      await this.router.navigate(['/dashboard']);
    } catch (err) {
      const rejected =
        err instanceof HttpErrorResponse &&
        err.status === 422 &&
        err.error?.code === 'pey_rejected';
      this.error.set(
        rejected
          ? 'Pey no reconosio esta yave. Revisa que la copiaste completa de tu portal.'
          : 'No pudimos conectar tu cuenta. Intenta de nuebo.',
      );
      this.saving.set(false);
    }
  }

  protected async back(): Promise<void> {
    await this.router.navigate(['/perfil']);
  }
}
