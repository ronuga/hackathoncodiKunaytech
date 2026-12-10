import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { PersonalQr, PersonalQrService } from '../../../core/pey/personal-qr.service';
import { PeyAccountService } from '../../../core/pey/pey-account.service';
import { qrMatrix, qrPng } from '../../../core/pey/qr-matrix';
import { PeyCredit } from '../../../shared/pey-credit/pey-credit';
import { QrCode } from '../../../shared/qr-code/qr-code';

@Component({
  selector: 'app-mi-qr',
  imports: [RouterLink, QrCode, PeyCredit],
  templateUrl: './mi-qr.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MiQr {
  private readonly auth = inject(AuthService);
  private readonly pey = inject(PeyAccountService);
  private readonly personalQr = inject(PersonalQrService);

  protected readonly user = this.auth.user;
  protected readonly demo = this.auth.demo;
  protected readonly account = this.pey.account;

  protected readonly loading = signal(true);
  protected readonly qr = signal<PersonalQr | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly peyHelp = signal(false);

  protected readonly connected = computed(() => this.account()?.connected === true);
  protected readonly accountLine = computed(() => {
    const account = this.account();
    if (!account?.alias) return '';
    return account.last4 ? `${account.alias} ••${account.last4}` : account.alias;
  });
  protected readonly qrLabel = computed(() => `QR de cobro de ${this.user()?.name ?? 'Cobra'}`);
  protected readonly fileName = computed(() => `mi-qr-${slug(this.user()?.name ?? 'cobra')}.png`);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    if (this.demo() && !this.user()) {
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    this.peyHelp.set(false);
    try {
      const account = await this.pey.get();
      if (!account.connected) return;
      this.qr.set(await this.personalQr.getOrCreate());
    } catch (err) {
      this.peyHelp.set(
        err instanceof HttpErrorResponse && (err.status === 502 || err.status === 422),
      );
      this.error.set(messageFrom(err));
    } finally {
      this.loading.set(false);
    }
  }

  protected print(): void {
    const body = document.body;
    body.classList.add('printing-qr');
    const clear = () => {
      body.classList.remove('printing-qr');
      window.removeEventListener('afterprint', clear);
    };
    window.addEventListener('afterprint', clear);
    window.print();
    setTimeout(clear, 1500);
  }

  protected async download(): Promise<void> {
    const file = await this.qrFile();
    if (!file) return;
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  protected async share(): Promise<void> {
    const file = await this.qrFile();
    if (!file) return;
    const text = `Escanea mi QR de CoDi y paga el monto que quieras (${this.qr()?.concept}).`;
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], text }).catch(() => undefined);
      return;
    }
    await this.download();
  }

  private async qrFile(): Promise<File | null> {
    const qr = this.qr();
    if (!qr) return null;
    const blob = await qrPng(qrMatrix(qr.qrString));
    return new File([blob], this.fileName(), { type: 'image/png' });
  }
}

function messageFrom(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { code?: unknown; message?: unknown } | null;
    if (body?.code === 'pey_missing') return 'Conecta tu cuenta Pey para aser tu QR.';
    if (typeof body?.message === 'string') return body.message;
    if (err.status === 0) return 'Sin conecsion. Rebisa tu internet e intenta de nuevo.';
  }
  return 'No pudimos preparar tu QR. Intenta de nuebo.';
}

function slug(text: string): string {
  return (
    text
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'cobra'
  );
}
