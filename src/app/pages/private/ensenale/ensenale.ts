import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { ChargeMethod } from '../../../core/charges/charges.service';
import { ProfilesService } from '../../../core/profiles/profiles.service';
import { PayTutorial } from '../../../shared/pay-tutorial/pay-tutorial';

@Component({
  selector: 'app-ensenale',
  imports: [RouterLink, PayTutorial],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="fixed inset-0 z-30 overflow-y-auto bg-white lg:static lg:z-auto lg:overflow-visible lg:bg-transparent"
    >
      <div
        class="mx-auto flex min-h-full max-w-xl flex-col gap-5 px-6 pt-12 pb-10 lg:min-h-0 lg:max-w-4xl lg:px-10 lg:pt-4"
      >
        <header class="flex items-center justify-between lg:hidden">
          <a
            routerLink="/dashboard"
            aria-label="Cerrar"
            class="flex size-11 items-center justify-center rounded-full bg-soft"
          >
            <svg
              class="size-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.2"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </a>
          <span class="text-[17px] font-bold">Enséñale a pagar</span>
          <span class="w-11"></span>
        </header>
        <div class="flex flex-col gap-1.5">
          <h1 class="hidden text-[26px] font-bold tracking-[-0.03em] lg:block">Enséñale a pagar</h1>
          <p class="text-[15px] leading-[1.45] text-muted">
            Así le enseñamos a tu cliente a pagar con CoDi, en voz alta. Para que salga en la
            pantalla del cliente, prende «Al generar, enseñarle a pagar con voz» en Cobrar.
          </p>
        </div>
        <div
          role="tablist"
          aria-label="Forma de pago"
          class="grid grid-cols-3 gap-1.5 rounded-2xl bg-soft p-1.5"
        >
          @for (option of options; track option.id) {
            <button
              type="button"
              role="tab"
              [attr.aria-selected]="method() === option.id"
              (click)="method.set(option.id)"
              class="h-11 cursor-pointer rounded-xl text-sm font-bold transition"
              [class]="method() === option.id ? 'bg-white shadow-sm' : 'text-muted hover:text-ink'"
            >
              {{ option.label }}
            </button>
          }
        </div>
        <span class="text-xs font-semibold tracking-[0.1em] text-muted uppercase"
          >Vista previa</span
        >
        <section class="rounded-3xl bg-white lg:p-6 lg:ring-[1.5px] lg:ring-[#eef0ee]">
          <app-pay-tutorial
            [method]="method()"
            [businessName]="business()?.name ?? null"
            [voice]="false"
            (closed)="close()"
          />
        </section>
      </div>
    </div>
  `,
})
export class Ensenale {
  private readonly profiles = inject(ProfilesService);
  private readonly router = inject(Router);
  protected readonly business = this.profiles.activeBusiness;
  protected readonly method = signal<ChargeMethod>('qr');
  protected readonly options: Array<{ id: ChargeMethod; label: string }> = [
    { id: 'qr', label: 'Con QR' },
    { id: 'push', label: 'A su celular' },
    { id: 'link', label: 'Por WhatsApp' },
  ];

  constructor() {
    void this.profiles.load().catch(() => undefined);
  }

  protected close(): void {
    void this.router.navigateByUrl('/dashboard');
  }
}
