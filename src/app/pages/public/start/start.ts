import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { LANDING_URL } from '../../../core/landing';

const ERRORS: Record<string, string> = {
  google: 'No pudimos iniciar secion con Google. Intenta de nuebo.',
  cancelado: 'Cancelaste el inicio de secion. Puedes intentarlo otra ves.',
};

@Component({
  selector: 'app-start',
  template: `
    <main
      class="flex min-h-dvh flex-col items-center justify-center gap-4 bg-white px-6 text-center font-sans text-ink"
    >
      @if (error(); as message) {
        <h1 class="text-2xl font-bold tracking-[-0.03em]">No pudimos entrar con Google</h1>
        <p class="max-w-sm text-sm leading-snug text-muted">{{ message }}</p>
        <button
          type="button"
          class="mt-1 flex h-12 cursor-pointer items-center rounded-2xl bg-ink px-5 text-sm font-bold text-white"
          (click)="enter()"
        >
          Intentar de nuevo
        </button>
        <a [href]="landing" class="text-sm font-bold text-forest underline">Volver al inicio</a>
      } @else {
        <span
          class="size-10 animate-spin rounded-full border-[3px] border-line border-t-ink"
          aria-hidden="true"
        ></span>
        <p role="status" class="text-sm font-semibold text-muted">Entrando con Google…</p>
      }
    </main>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Start {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly document = inject(DOCUMENT);

  protected readonly error = signal<string | null>(null);
  protected readonly landing = LANDING_URL;

  constructor() {
    const error = this.route.snapshot.queryParamMap.get('error');
    if (error) {
      this.error.set(ERRORS[error] ?? ERRORS['google']);
      return;
    }
    void this.auth.loadSession().then((user) => {
      if (user) void this.router.navigate(['/dashboard']);
      else this.enter();
    });
  }

  protected enter(): void {
    this.document.location.assign('/api/auth/google');
  }
}
