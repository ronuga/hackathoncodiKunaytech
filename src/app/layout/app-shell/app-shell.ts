import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { money } from '../../core/charges/charge-format';
import type { Charge } from '../../core/charges/charges.service';
import { ChargesService } from '../../core/charges/charges.service';
import { LANDING_URL } from '../../core/landing';
import { PeyAccountService } from '../../core/pey/pey-account.service';
import { ProfilesService } from '../../core/profiles/profiles.service';
import { VoiceService } from '../../core/voice/voice.service';
import { ICONS, SIDEBAR, TABS } from './nav';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  templateUrl: './app-shell.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppShell {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly pey = inject(PeyAccountService);
  private readonly voice = inject(VoiceService);
  private readonly profiles = inject(ProfilesService);
  private readonly charges = inject(ChargesService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly latestPaid = signal<Charge | null>(null);
  protected readonly money = money;
  private readonly seenPaid = new Set<string>();
  private ordersTimer: ReturnType<typeof setInterval> | undefined;
  private hideTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly icons = ICONS;
  protected readonly sidebar = SIDEBAR;
  protected readonly tabs = TABS;
  protected readonly user = this.auth.user;
  protected readonly demo = this.auth.demo;
  protected readonly account = this.pey.account;
  protected readonly peyConnected = computed(() => this.account()?.connected === true);
  protected readonly voiceEnabled = this.voice.enabled;
  protected readonly voiceSupported = this.voice.supported;
  protected readonly voices = this.voice.voices;
  protected readonly currentVoice = this.voice.current;
  protected readonly chosenVoice = this.voice.chosen;
  protected readonly voiceMenu = signal(false);

  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  protected readonly onDashboard = computed(() => {
    const path = this.url().split(/[?#]/)[0];
    return path === '/dashboard' || path === '/dashboard/';
  });

  protected readonly initials = computed(() => {
    const parts = (this.user()?.name ?? 'Invitado').trim().split(/\s+/);
    return (
      (parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')
    ).toUpperCase();
  });

  constructor() {
    if (this.user()) void this.pey.get().catch(() => undefined);
    if (this.user() && !this.demo()) {
      void this.checkCatalogOrders(true);
      this.ordersTimer = setInterval(() => void this.checkCatalogOrders(false), 15_000);
      this.destroyRef.onDestroy(() => {
        clearInterval(this.ordersTimer);
        clearTimeout(this.hideTimer);
      });
    }
  }

  private async checkCatalogOrders(initial: boolean): Promise<void> {
    try {
      const list = await this.charges.list({ limit: 100 });
      const catalogOrders = list.items.filter((charge) =>
        charge.concept.toLowerCase().startsWith('catálogo'),
      );
      if (initial) {
        for (const charge of catalogOrders) {
          if (charge.status === 'paid') this.seenPaid.add(charge.id);
        }
        return;
      }
      const paid = catalogOrders
        .filter((charge) => charge.status === 'paid' && !this.seenPaid.has(charge.id))
        .sort((a, b) => (b.paidAt ?? b.createdAt) - (a.paidAt ?? a.createdAt))[0];
      for (const charge of catalogOrders) {
        if (charge.status === 'paid') this.seenPaid.add(charge.id);
      }
      if (!paid) return;
      this.latestPaid.set(paid);
      this.voice.announce(`Te pagaron ${money(paid.amount)} del catálogo.`);
      clearTimeout(this.hideTimer);
      this.hideTimer = setTimeout(() => this.latestPaid.set(null), 12_000);
    } catch {}
  }

  protected dismissPaid(): void {
    clearTimeout(this.hideTimer);
    this.latestPaid.set(null);
  }

  protected toggleVoice(): void {
    this.voice.toggle();
  }

  protected selectVoice(name: string | null): void {
    this.voice.select(name);
    this.voice.preview();
  }

  protected previewVoice(): void {
    this.voice.preview();
  }

  protected async logout(): Promise<void> {
    this.voice.announce('Cerraste sesión. ¡Hasta pronto!');
    await this.auth.logout();
    this.profiles.clear();
    window.location.assign(LANDING_URL);
  }

  protected async exitDemo(): Promise<void> {
    this.auth.demo.set(false);
    window.location.assign(LANDING_URL);
  }
}
