import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';

@Component({
  selector: 'app-proximamente',
  imports: [RouterLink],
  template: `
    <section
      class="mx-auto flex max-w-md flex-col items-center gap-3 px-6 pt-24 text-center lg:pt-32"
    >
      <span class="text-xs font-semibold tracking-[0.1em] text-forest uppercase">Muy pronto</span>
      <h1 class="text-3xl font-bold tracking-[-0.03em]">{{ title }}</h1>
      <p class="text-muted">Esta pantalla ya está diseñada y es la siguiente en construirse.</p>
      <a
        routerLink="/dashboard"
        class="mt-3 flex h-12 items-center rounded-2xl bg-ink px-5 text-sm font-bold text-white"
        >Volver al inicio</a
      >
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Proximamente {
  protected readonly title: string = inject(ActivatedRoute).snapshot.data['screen'] ?? 'Muy pronto';
}
