import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import {
  METHOD_LABEL,
  STATUS_BADGE,
  STATUS_LABEL,
  chargeWho,
  isCatalogCharge,
  money,
  timeLeft,
  when,
} from '../../../core/charges/charge-format';
import { type Charge, ChargesService } from '../../../core/charges/charges.service';
import {
  type ScreenMessage,
  openCustomerScreen,
  screenChannel,
} from '../../../core/charges/customer-screen';
import { PeyAccountService } from '../../../core/pey/pey-account.service';
import { type Business, ROLE_LABEL } from '../../../core/profiles/profiles.service';
import { type Team, TeamService } from '../../../core/profiles/team.service';
import { ICONS } from '../../../layout/app-shell/nav';
import { ProfileBadge } from '../../../shared/profile-badge/profile-badge';
import { SetupSteps, type SetupStep } from '../../../shared/setup-steps/setup-steps';

interface Tool {
  path: string;
  label: string;
  hint: string;
  icon: string;
  featured?: boolean;
  soon?: boolean;
  only?: 'web' | 'mobile';
  badge?: number;
}

interface Day {
  label: string;
  amount: number;
}

const DAYS = ['LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB', 'DOM'];
const LOYALTY_ICON =
  'M5 5h14a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zM7 10.4a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2zM12 10.4a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2zM17 10.2l.6 1.2 1.3.2-.9.9.2 1.3-1.2-.6-1.2.6.2-1.3-.9-.9 1.3-.2z';
const PROMO_ICON =
  'M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01';
const EDIT_ICON = 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z';
const SCREEN_ICON =
  'M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 21h8M12 17v4';
const TEAM_ICON =
  'M9 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM2 21a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3';
const PHONE_ICON = 'M9 2h6a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3zM11 18h2';
const CLOCK_ICON = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2';

@Component({
  selector: 'app-inicio-negocio',
  imports: [RouterLink, NgTemplateOutlet, ProfileBadge, SetupSteps],
  templateUrl: './inicio-negocio.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InicioNegocio {
  readonly business = input.required<Business>();

  private readonly charges = inject(ChargesService);
  private readonly teams = inject(TeamService);
  protected readonly roleLabel = ROLE_LABEL;
  protected readonly manages = computed(() => this.business().role !== 'cashier');
  protected readonly isOwner = computed(() => this.business().role === 'owner');
  protected readonly businessCode = computed(
    () => this.team()?.business.code ?? this.business().code,
  );
  protected readonly team = signal<Team | null>(null);
  protected readonly securityOpen = signal(false);
  protected readonly revokeTeam = signal(false);
  protected readonly rotating = signal(false);
  protected readonly securityError = signal('');
  protected readonly securityNotice = signal('');
  protected readonly teamPeople = computed(() => {
    const team = this.team();
    if (!team) return 0;
    return Math.max(0, team.members.length - 1) + team.invites.length + team.requests.length;
  });
  protected readonly teamInitials = computed(() =>
    (this.team()?.members ?? []).slice(0, 4).map((m) => {
      const parts = m.name.trim().split(/\s+/);
      return (
        (parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')
      ).toUpperCase();
    }),
  );
  protected readonly account = inject(PeyAccountService).account;
  protected readonly icons = ICONS;
  protected readonly statusLabel = STATUS_LABEL;
  protected readonly statusBadge = STATUS_BADGE;
  protected readonly methodLabel = METHOD_LABEL;
  protected readonly screenIcon = SCREEN_ICON;
  protected readonly phoneIcon = PHONE_ICON;
  protected readonly clockIcon = CLOCK_ICON;

  protected readonly items = signal<Charge[] | null>(null);
  protected readonly screenActive = signal(false);

  protected readonly setupSteps = computed<SetupStep[]>(() => {
    const business = this.business();
    const team = this.team();
    const charges = this.items() ?? [];
    const latest = charges[0];
    const shared = charges.some(
      (charge) => charge.method !== 'qr' || !!charge.phone || !!charge.phoneLast4,
    );
    const joined =
      !!team && (team.members.length > 1 || team.invites.length > 0 || team.requests.length > 0);
    return [
      {
        id: 'pey',
        label: 'Conecta tu cuenta Pey',
        hint: 'Tus cobros caen en tu banco',
        done: this.account()?.connected === true || team?.canCharge === true,
        link: '/cuenta',
      },
      {
        id: 'business',
        label: 'Tu negocio está listo',
        hint: 'Nombre y logo en el QR',
        done: true,
        link: `/negocios/${business.id}`,
      },
      {
        id: 'sale',
        label: 'Haz tu primer cobro',
        hint: 'Te avisamos en cuanto te paguen',
        done: charges.length > 0,
        link: '/cobrar',
        queryParams: { volver: `/negocios/${business.id}/inicio` },
      },
      {
        id: 'share',
        label: 'Comparte tu cobro',
        hint: 'WhatsApp, link o pantalla del cliente',
        done: shared,
        link: latest ? ['/movimientos', latest.id] : '/cobrar',
        queryParams: { volver: `/negocios/${business.id}/inicio` },
      },
      {
        id: 'team',
        label: 'Invita a tu equipo',
        hint: 'Tus cajeros cobran con su Google',
        done: joined,
        link: `/negocios/${business.id}/equipo`,
      },
    ];
  });
  protected readonly setupDone = computed(() => this.setupSteps().every((step) => step.done));

  private readonly startOfToday = computed(() => {
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    return day.getTime();
  });
  private readonly paidToday = computed(() =>
    (this.items() ?? []).filter(
      (c) => c.status === 'paid' && (c.paidAt ?? c.createdAt) >= this.startOfToday(),
    ),
  );
  private readonly paidYesterday = computed(() => {
    const start = new Date(this.startOfToday());
    const from = new Date(start);
    from.setDate(start.getDate() - 1);
    return (this.items() ?? []).filter((c) => {
      const at = c.paidAt ?? c.createdAt;
      return c.status === 'paid' && at >= from.getTime() && at < start.getTime();
    });
  });
  private readonly pending = computed(() =>
    (this.items() ?? [])
      .filter((c) => c.status === 'pending')
      .sort((a, b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity)),
  );

  protected readonly soldToday = computed(() => {
    const text = money(this.sum(this.paidToday()));
    return { int: text.slice(0, -3), dec: text.slice(-3) };
  });
  protected readonly todaySummary = computed(() => {
    const sales = this.paidToday().length;
    const pending = this.pending().length;
    return `${sales} ${sales === 1 ? 'venta' : 'ventas'} · ${pending} ${
      pending === 1 ? 'pendiente' : 'pendientes'
    }`;
  });
  protected readonly yesterdaySummary = computed(() => {
    const sales = this.paidYesterday();
    if (!sales.length || this.paidToday().length) return null;
    return `Ayer: ${money(this.sum(sales))} · ${sales.length} ${
      sales.length === 1 ? 'venta' : 'ventas'
    }`;
  });
  protected readonly owedTotal = computed(() => money(this.sum(this.pending())));
  protected readonly owed = computed(() =>
    this.pending()
      .slice(0, 3)
      .map((c) => ({
        id: c.id,
        who: chargeWho(c),
        catalog: isCatalogCharge(c),
        method: this.methodLabel[c.method],
        methodIcon: c.method === 'link' ? ICONS.link : c.method === 'push' ? PHONE_ICON : ICONS.qr,
        expires: c.expiresAt ? `vence ${timeLeft(c.expiresAt)}` : 'sin límite',
        amount: money(c.amount),
      })),
  );
  protected readonly sales = computed(() =>
    (this.items() ?? []).slice(0, 6).map((c) => {
      const catalog = isCatalogCharge(c);
      return {
        id: c.id,
        method: c.method,
        status: c.status,
        who: chargeWho(c),
        customerId: c.customerId,
        catalog,
        sub: `${catalog ? c.concept.replace(/^Catálogo\s*·\s*/i, '') : c.concept} · ${
          c.status === 'pending' && c.expiresAt
            ? `vence ${timeLeft(c.expiresAt)}`
            : when(c.createdAt)
        }`,
        amount: money(c.amount),
        struck: c.status === 'expired' || c.status === 'canceled',
      };
    }),
  );

  protected readonly week = computed<Day[]>(() => {
    const start = new Date(this.startOfToday());
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    const days = DAYS.map((label) => ({ label, amount: 0 }));
    for (const c of this.items() ?? []) {
      if (c.status !== 'paid') continue;
      const at = c.paidAt ?? c.createdAt;
      if (at < start.getTime()) continue;
      days[(new Date(at).getDay() + 6) % 7].amount += c.amount;
    }
    return days;
  });
  protected readonly weekTotal = computed(() =>
    money(this.week().reduce((total, day) => total + day.amount, 0)),
  );
  private readonly weekMax = computed(() => Math.max(0, ...this.week().map((d) => d.amount)));
  protected readonly bestDay = computed(() => {
    const max = this.weekMax();
    return max ? this.week().findIndex((d) => d.amount === max) : -1;
  });

  protected readonly tools = computed<Tool[]>(() => {
    const id = this.business().id;
    const manages = this.manages();
    const tools: Tool[] = [
      {
        path: '/catalogo',
        label: 'Catálogo en línea',
        hint: 'Tus productos con cobro CoDi',
        icon: ICONS.catalog,
        featured: true,
        soon: true,
      },
      {
        path: '/lealtad',
        label: 'Tarjeta de lealtad',
        hint: 'Sellos por compra y un premio para tus clientes',
        icon: LOYALTY_ICON,
      },
    ];
    if (manages) {
      tools.push({
        path: `/negocios/${id}/equipo`,
        label: 'Tu equipo',
        hint: 'Invita cajeros con su Google',
        icon: TEAM_ICON,
        only: 'mobile',
        badge: this.team()?.requests.length ?? 0,
      });
    }
    tools.push(
      {
        path: `/negocios/${id}/promociones`,
        label: 'Promociones',
        hint: 'Descuentos, cupones y premios CoDi',
        icon: PROMO_ICON,
      },
      {
        path: '/facturacion',
        label: 'Facturación',
        hint: 'Factura CFDI al pagar con CoDi',
        icon: ICONS.invoice,
        soon: true,
      },
      {
        path: `/negocios/${id}/clientes`,
        label: 'Clientes',
        hint: 'Quién te compra y cada cuánto',
        icon: ICONS.contacts,
        only: 'web',
      },
    );
    if (manages) {
      tools.push({
        path: `/negocios/${id}`,
        label: 'Editar negocio',
        hint: 'Nombre y logo del QR',
        icon: EDIT_ICON,
        only: 'mobile',
      });
    }
    return tools;
  });

  constructor() {
    effect(() => {
      const id = this.business().id;
      untracked(() => {
        this.items.set(null);
        void this.charges
          .list({ profile: id, limit: 100 })
          .then((list) => {
            if (this.business().id === id) this.items.set(list.items);
          })
          .catch(() => this.items.set([]));
        this.team.set(null);
        if (this.business().role !== 'cashier') {
          void this.teams
            .get(id)
            .then((team) => {
              if (this.business().id === id) this.team.set(team);
            })
            .catch(() => undefined);
        }
      });
    });

    const channel = screenChannel();
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (channel) {
      channel.onmessage = (event: MessageEvent<ScreenMessage>) => {
        const type = event.data?.type;
        if (type === 'alive' || type === 'hello') {
          clearTimeout(timer);
          this.screenActive.set(true);
          timer = setTimeout(() => this.screenActive.set(false), 5000);
        } else if (type === 'bye') {
          clearTimeout(timer);
          this.screenActive.set(false);
        }
      };
      channel.postMessage({ type: 'ping' } satisfies ScreenMessage);
    }
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(timer);
      channel?.close();
    });
  }

  protected openScreen(): void {
    openCustomerScreen();
  }

  protected openSecurity(): void {
    if (!this.isOwner()) return;
    this.securityError.set('');
    this.securityNotice.set('');
    this.revokeTeam.set(false);
    this.securityOpen.set(true);
  }

  protected closeSecurity(): void {
    if (this.rotating()) return;
    this.securityOpen.set(false);
  }

  protected onRevokeChange(event: Event): void {
    this.revokeTeam.set((event.target as HTMLInputElement).checked);
  }

  protected async rotateCode(): Promise<void> {
    if (!this.isOwner() || this.rotating()) return;
    const revoke = this.revokeTeam();
    this.rotating.set(true);
    this.securityError.set('');
    try {
      const team = await this.teams.rotateCode(this.business().id, revoke);
      this.team.set(team);
      this.securityNotice.set(
        revoke
          ? `ID nuevo: ${team.business.code}. El equipo anterior ya no tiene acceso.`
          : `ID nuevo: ${team.business.code}.`,
      );
      this.securityOpen.set(false);
      this.revokeTeam.set(false);
    } catch (err) {
      this.securityError.set(messageFrom(err, 'No pudimos rotar el ID. Intenta de nuebo.'));
    } finally {
      this.rotating.set(false);
    }
  }

  protected barHeight(day: Day): string {
    const max = this.weekMax();
    if (!day.amount || !max) return '6px';
    return `${Math.max(10, Math.round((day.amount / max) * 100))}%`;
  }

  private sum(charges: Charge[]): number {
    return Math.round(charges.reduce((total, c) => total + c.amount * 100, 0)) / 100;
  }
}

function messageFrom(err: unknown, fallback: string): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { message?: unknown } | null;
    if (typeof body?.message === 'string') return body.message;
    if (err.status === 0) return 'Sin conecsion. Rebisa tu internet e intenta de nuevo.';
  }
  return fallback;
}
