import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { ProfilesService } from '../../../core/profiles/profiles.service';
import { InicioNegocio } from '../dashboard/inicio-negocio';

@Component({
  selector: 'app-negocio-inicio',
  imports: [InicioNegocio, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (business(); as b) {
      <app-inicio-negocio [business]="b" />
    } @else if (loaded()) {
      <div class="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-20 text-center">
        <h1 class="text-2xl font-bold tracking-[-0.03em]">No encontramos ese negocio</h1>
        <p class="text-[15px] text-muted">Puede que ya no seas parte de su equipo.</p>
        <a routerLink="/dashboard" class="mt-2 text-sm font-bold underline">Ir al inicio</a>
      </div>
    } @else {
      <p class="py-20 text-center text-sm text-muted">Cargando…</p>
    }
  `,
})
export class NegocioInicio {
  private readonly profiles = inject(ProfilesService);
  private readonly id = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id') ?? '')),
    { initialValue: '' },
  );
  protected readonly loaded = computed(() => this.profiles.profiles() !== null);
  protected readonly business = computed(
    () => this.profiles.businesses().find((b) => b.id === this.id()) ?? null,
  );

  constructor() {
    void this.profiles.load().catch(() => undefined);
    effect(() => {
      const business = this.business();
      untracked(() => {
        if (business && this.profiles.activeId() !== business.id) {
          void this.profiles.setActive(business.id).catch(() => undefined);
        }
      });
    });
  }
}
