import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { PERSONAL, ProfilesService } from '../../core/profiles/profiles.service';
import { ProfileBadge } from '../profile-badge/profile-badge';

@Component({
  selector: 'app-profile-switcher',
  imports: [RouterLink, ProfileBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'relative',
    '(document:click)': 'onDocumentClick($event)',
    '(document:keydown.escape)': 'open.set(false)',
  },
  template: `
    <button
      type="button"
      (click)="open.set(!open())"
      [attr.aria-expanded]="open()"
      aria-haspopup="menu"
      class="flex h-11 max-w-60 cursor-pointer items-center gap-2 rounded-full bg-soft pr-3.5 pl-1.5 text-[15px] font-bold transition hover:bg-[#eceeed]"
    >
      <app-profile-badge [business]="active()" [size]="32" [round]="!active()" />
      <span class="truncate">{{ active()?.name ?? 'Perfil personal' }}</span>
      <svg
        class="size-3.5 flex-none transition"
        [class.rotate-180]="open()"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.6"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M6 9l6 6 6-6" />
      </svg>
    </button>

    @if (open()) {
      <div
        role="menu"
        class="absolute top-[52px] left-1/2 z-40 flex w-72 -translate-x-1/2 flex-col gap-1 rounded-[22px] bg-white p-2 shadow-[0_18px_50px_-12px_rgba(11,13,12,0.28)] ring-[1.5px] ring-[#eef0ee] lg:right-0 lg:left-auto lg:translate-x-0"
      >
        <span class="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-[0.1em] text-muted uppercase"
          >Cobrar como</span
        >
        @for (option of options(); track option.id) {
          <button
            type="button"
            role="menuitemradio"
            [attr.aria-checked]="option.id === activeId()"
            (click)="pick(option.id)"
            class="flex cursor-pointer items-center gap-3 rounded-2xl p-2 text-left transition hover:bg-soft"
          >
            <app-profile-badge [business]="option.business" [size]="40" />
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="truncate text-[15px] font-bold">{{ option.name }}</span>
              <span class="text-xs text-muted">{{ option.business ? 'Negocio' : 'Personal' }}</span>
            </span>
            @if (option.id === activeId()) {
              <svg
                class="size-5 flex-none text-forest"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.6"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M5 12l5 5L20 7" />
              </svg>
            }
          </button>
        }
        @if (error()) {
          <p role="alert" class="px-3 py-1 text-xs font-semibold text-[#a8322a]">{{ error() }}</p>
        }
        <span class="my-1 h-px bg-[#eef0ee]"></span>
        @if (user()) {
          <a
            routerLink="/negocios/nuevo"
            (click)="open.set(false)"
            class="flex h-11 items-center gap-2 rounded-2xl px-3 text-sm font-bold hover:bg-soft"
          >
            <svg
              class="size-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.4"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M12 5v14M5 12h14" />
            </svg>
            Abrir un negocio
          </a>
        }
        <a
          routerLink="/perfiles"
          (click)="open.set(false)"
          class="flex h-11 items-center rounded-2xl px-3 text-sm font-semibold text-muted hover:bg-soft"
        >
          Administrar perfiles
        </a>
      </div>
    }
  `,
})
export class ProfileSwitcher {
  private readonly profiles = inject(ProfilesService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly user = inject(AuthService).user;
  protected readonly open = signal(false);
  protected readonly error = signal('');
  protected readonly active = this.profiles.activeBusiness;
  protected readonly activeId = this.profiles.activeId;
  protected readonly options = computed(() => [
    { id: PERSONAL, name: this.user()?.name ?? 'Perfil personal', business: null },
    ...this.profiles.businesses().map((b) => ({ id: b.id, name: b.name, business: b })),
  ]);

  constructor() {
    void this.profiles.load().catch(() => undefined);
  }

  protected async pick(id: string): Promise<void> {
    this.error.set('');
    if (id === this.activeId()) {
      this.open.set(false);
      return;
    }
    try {
      await this.profiles.setActive(id);
      this.open.set(false);
    } catch {
      this.error.set('No pudimos canbiar de perfil. Intenta de nuevo.');
    }
  }

  protected onDocumentClick(event: MouseEvent): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node))
      this.open.set(false);
  }
}
