import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
  METHOD_ICON,
  STATUS_BADGE,
  STATUS_LABEL,
  chargeWho,
  isCatalogCharge,
  money,
  timeLeft,
  when,
} from '../../../core/charges/charge-format';
import { type ChargeList, ChargesService } from '../../../core/charges/charges.service';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { PeyAccountService } from '../../../core/pey/pey-account.service';
import { ProfilesService, ROLE_LABEL } from '../../../core/profiles/profiles.service';
import { ProfileBadge } from '../../../shared/profile-badge/profile-badge';
import { ICONS } from '../../../layout/app-shell/nav';

interface QuickAction {
  path: string;
  label: string;
  hint: string;
  icon: string;
  accent?: boolean;
  query?: Record<string, string>;
}

interface WeekDay {
  label: string;
  amount: number;
  count: number;
}

@Component({
  selector: 'app-dashboard',
  imports: [RouterLink, ProfileBadge],
  styleUrl: './dashboard.scss',
  templateUrl: './dashboard.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Dashboard {
  private readonly auth = inject(AuthService);
  private readonly pey = inject(PeyAccountService);
  private readonly profiles = inject(ProfilesService);
  private readonly charges = inject(ChargesService);

  protected readonly icons = ICONS;
  protected readonly user = this.auth.user;
  protected readonly demo = this.auth.demo;
  protected readonly account = this.pey.account;
  protected readonly businesses = this.profiles.businesses;
  protected readonly activeBusiness = this.profiles.activeBusiness;
  protected readonly activeId = this.profiles.activeId;
  protected readonly invitations = this.profiles.invitations;
  protected readonly roleLabel = ROLE_LABEL;

  protected readonly firstName = computed(
    () => this.user()?.name.trim().split(/\s+/)[0] ?? (this.demo() ? 'invitado' : ''),
  );
  protected readonly initials = computed(() => {
    const parts = (this.user()?.name ?? 'Invitado').trim().split(/\s+/);
    return (
      (parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')
    ).toUpperCase();
  });
  protected readonly peyConnected = computed(() => this.account()?.connected === true);

  protected readonly weekDays = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

  protected readonly week = computed<WeekDay[]>(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));

    const days: WeekDay[] = this.weekDays.map((label) => ({ label, amount: 0, count: 0 }));
    for (const charge of this.list()?.items ?? []) {
      if (charge.status !== 'paid') continue;
      const paidAt = charge.paidAt ?? charge.createdAt;
      if (paidAt < start.getTime()) continue;
      const day = (new Date(paidAt).getDay() + 6) % 7;
      days[day].amount += charge.amount;
      days[day].count += 1;
    }
    return days;
  });
  protected readonly weekMax = computed(() => Math.max(0, ...this.week().map((day) => day.count)));
  protected readonly weekSummary = computed(() => {
    const days = this.week();
    const count = days.reduce((total, day) => total + day.count, 0);
    if (!count) return 'Aparece cuando tengas cobros pagados.';
    const amount = days.reduce((total, day) => total + day.amount, 0);
    return `Esta semana: ${money(amount)} en ${count} ${count === 1 ? 'cobro pagado' : 'cobros pagados'}.`;
  });

  protected barHeight(day: WeekDay): string {
    const max = this.weekMax();
    if (!day.count || !max) return '0.375rem';
    return `${Math.max(12, Math.round((day.count / max) * 100))}%`;
  }

  protected readonly statusLabel = STATUS_LABEL;
  protected readonly statusBadge = STATUS_BADGE;
  private readonly list = signal<ChargeList | null>(null);

  protected readonly collectedToday = computed(() => money(this.list()?.totals.paidToday ?? 0));
  protected readonly owedTotal = computed(() => money(this.list()?.totals.pending ?? 0));
  protected readonly paidTodayCount = computed(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return (this.list()?.items ?? []).filter(
      (c) => c.status === 'paid' && (c.paidAt ?? 0) >= start.getTime(),
    ).length;
  });
  protected readonly owed = computed(() =>
    (this.list()?.items ?? [])
      .filter((c) => c.status === 'pending')
      .sort((a, b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity))
      .slice(0, 3)
      .map((c) => ({
        id: c.id,
        who: chargeWho(c),
        sub: `${c.concept} · ${c.expiresAt ? `vence ${timeLeft(c.expiresAt)}` : 'sin límite'}`,
        amount: money(c.amount),
      })),
  );
  protected readonly recent = computed(() =>
    (this.list()?.items ?? []).slice(0, 5).map((c) => {
      const business = c.business ?? this.businesses().find((b) => b.id === c.businessId) ?? null;
      const catalog = isCatalogCharge(c);
      return {
        id: c.id,
        status: c.status,
        methodIcon: METHOD_ICON[c.method],
        who: chargeWho(c),
        profile: business?.name ?? 'Personal',
        customerId: c.customerId,
        catalog,
        sub: `${catalog ? c.concept.replace(/^Catálogo\s*·\s*/i, '') : c.concept} · ${when(c.createdAt)}`,
        amount: money(c.amount),
      };
    }),
  );
  protected readonly learnedThisMonth = computed(() => this.list()?.totals.learnedThisMonth ?? 0);

  protected readonly actions: QuickAction[] = [
    { path: '/qr', label: 'Mi QR', hint: 'Para imprimir', icon: ICONS.qr },
    {
      path: '/cobrar',
      query: { enviar: 'celular' },
      label: 'Pedir dinero',
      hint: 'Cobro al celular',
      icon: ICONS.ask,
    },
    {
      path: '/cobrar',
      query: { enviar: 'link' },
      label: 'Link de pago',
      hint: 'WhatsApp y redes',
      icon: ICONS.link,
    },
    {
      path: '/verificar',
      label: '¿Me pagó?',
      hint: 'Revisa una captura',
      icon: ICONS.shield,
      accent: true,
    },
  ];

  constructor() {
    void this.profiles.load().catch(() => undefined);
    if (this.user()) {
      void this.charges
        .list({ limit: 100 })
        .then((list) => this.list.set(list))
        .catch(() => undefined);
    }
  }
}
