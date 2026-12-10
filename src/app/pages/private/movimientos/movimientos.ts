import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map } from 'rxjs';
import {
  METHOD_LABEL,
  STATUS_BADGE,
  STATUS_LABEL,
  chargeWho,
  isCatalogCharge,
  money,
  phoneText,
  timeLeft,
  when,
} from '../../../core/charges/charge-format';
import {
  type Charge,
  type ChargeDetail,
  type ChargeEvent,
  type ChargeList,
  type ChargeMethod,
  type ChargeStatus,
  ChargesService,
} from '../../../core/charges/charges.service';
import { type Business, PERSONAL, ProfilesService } from '../../../core/profiles/profiles.service';
import { ProfileBadge } from '../../../shared/profile-badge/profile-badge';

type StatusFilter = '' | Exclude<ChargeStatus, 'canceled'>;

interface Row {
  charge: Charge;
  business: Business | null;
  who: string;
  sub: string;
  catalog: boolean;
}

interface HistoryItem {
  text: string;
  at: number | null;
  time?: string;
  link?: string;
}

const LIST_EVERY_MS = 15_000;
const DETAIL_EVERY_MS = 5_000;
const PAGE_SIZE = 50;

const COUNT = new Intl.NumberFormat('es-MX');

@Component({
  selector: 'app-movimientos',
  imports: [RouterLink, ProfileBadge],
  templateUrl: './movimientos.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Movimientos {
  private readonly charges = inject(ChargesService);
  private readonly profiles = inject(ProfilesService);
  private readonly router = inject(Router);

  private readonly backTo = (() => {
    const value = inject(ActivatedRoute).snapshot.queryParamMap.get('volver');
    return value && /^\/negocios\/[A-Za-z0-9_-]+\/inicio$/.test(value) ? value : null;
  })();
  private readonly backBusinessId = this.backTo
    ? (/^\/negocios\/([^/]+)\/inicio$/.exec(this.backTo)?.[1] ?? null)
    : null;

  protected readonly money = money;
  protected readonly statusLabel = STATUS_LABEL;
  protected readonly statusBadge = STATUS_BADGE;
  protected readonly methodLabel = METHOD_LABEL;

  protected readonly statuses: Array<{ value: StatusFilter; label: string }> = [
    { value: '', label: 'Todos' },
    { value: 'paid', label: 'Pagados' },
    { value: 'pending', label: 'Pendientes' },
    { value: 'expired', label: 'Vencidos' },
  ];

  protected readonly selectedId = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => selectedFrom(this.router.url)),
    ),
    { initialValue: selectedFrom(this.router.url) },
  );

  protected readonly items = signal<Charge[] | null>(null);
  protected readonly loading = signal(true);
  protected readonly totals = signal<ChargeList['totals'] | null>(null);
  protected readonly total = signal(0);
  protected readonly page = signal(0);
  protected readonly limit = signal(PAGE_SIZE);
  protected readonly pageSizes = [10, 25, 50, 100];
  protected readonly status = signal<StatusFilter>('');
  protected readonly profile = signal(this.backBusinessId ?? '');
  protected readonly error = signal('');
  protected readonly detail = signal<ChargeDetail | null>(null);
  protected readonly detailError = signal('');
  protected readonly busy = signal(false);
  protected readonly confirmCancel = signal(false);
  private readonly now = signal(Date.now());
  private readonly cursors: Array<string | null> = [null];
  protected readonly nextCursor = signal<string | null>(null);
  private loadToken = 0;
  private readonly listTop = viewChild<ElementRef<HTMLElement>>('listTop');
  protected readonly skeletonRows = [0, 1, 2, 3, 4, 5];

  protected readonly businesses = this.profiles.businesses;
  protected readonly title = computed(() => {
    const business = this.businesses().find((b) => b.id === this.profile());
    return business ? `Tus cobros de ${business.name}` : 'Tus cobros';
  });
  protected readonly profileChips = computed(() => [
    { value: '', label: 'Todos' },
    { value: PERSONAL, label: 'Personal' },
    ...this.businesses().map((b) => ({ value: b.id, label: b.name })),
  ]);

  protected readonly paidTotal = computed(() => money(this.totals()?.paid ?? 0));
  protected readonly pendingTotal = computed(() => money(this.totals()?.pending ?? 0));
  protected readonly rows = computed<Row[]>(() => {
    const now = this.now();
    return (this.items() ?? []).map((charge) => {
      const catalog = isCatalogCharge(charge);
      return {
        charge,
        business: badgeOf(charge),
        who: chargeWho(charge),
        catalog,
        sub: `${catalog ? charge.concept.replace(/^Catálogo\s*·\s*/i, '') : charge.concept} · ${
          charge.seller ? `${charge.seller} · ${charge.caja ?? ''} · ` : ''
        }${
          charge.status === 'pending' && charge.expiresAt
            ? `vence ${timeLeft(charge.expiresAt, now)}`
            : when(charge.createdAt, now)
        }`,
      };
    });
  });

  protected readonly pageCount = computed(() =>
    Math.max(1, Math.ceil(this.total() / this.limit())),
  );
  protected readonly range = computed(() => {
    const total = this.total();
    const size = this.limit();
    const start = this.page() * size + 1;
    const end = Math.min(total, this.page() * size + this.rows().length);
    if (!total) return 'Sin cobros';
    return `${COUNT.format(start)}–${COUNT.format(end)} de ${COUNT.format(total)}`;
  });

  protected readonly focus = computed(() => {
    const id = this.selectedId();
    const now = this.now();
    const charge = (id && this.items()?.find((c) => c.id === id)) || this.rows()[0]?.charge || null;
    if (!charge) return null;
    const business = badgeOf(charge);
    let when2 = { label: '', value: '' };
    if (charge.status === 'paid' && charge.paidAt) {
      when2 = { label: 'Pagado', value: when(charge.paidAt, now) };
    } else if (charge.status === 'pending') {
      when2 = {
        label: 'Vence',
        value: charge.expiresAt ? timeLeft(charge.expiresAt, now) : 'Sin límite',
      };
    } else if (charge.status === 'expired' && charge.expiresAt) {
      when2 = { label: 'Venció', value: when(charge.expiresAt, now) };
    } else {
      when2 = { label: 'Creado', value: when(charge.createdAt, now) };
    }
    return {
      charge,
      who: chargeWho(charge),
      catalog: isCatalogCharge(charge),
      profileName: business?.name ?? 'Personal',
      when: when2,
    };
  });

  protected readonly expanded = signal(false);

  protected readonly view = computed(() => {
    const d = this.detail();
    if (!d) return null;
    const now = this.now();
    const business = badgeOf(d);
    let expires: string;
    if (d.status === 'paid') expires = '';
    else if (!d.expiresAt) expires = 'Sin límite';
    else if (d.status === 'pending')
      expires = `${when(d.expiresAt, now)} (${timeLeft(d.expiresAt, now)})`;
    else expires = when(d.expiresAt, now);
    return {
      d,
      business,
      catalog: isCatalogCharge(d),
      who: d.phone ? phoneText(d.phone) : d.phoneLast4 ? `Celular ••${d.phoneLast4}` : '',
      profileName: business?.name ?? 'Personal',
      seller: d.seller ? `${d.seller}${d.caja ? ` · ${d.caja}` : ''}` : '',
      expires,
      expiresLabel: d.status === 'pending' ? 'Vence' : 'Venció',
      created: when(d.createdAt, now),
      paid: d.paidAt ? when(d.paidAt, now) : '',
      shared: sharedWith(d.events),
      history: history(d, now),
    };
  });

  private listTimer: ReturnType<typeof setInterval> | undefined;
  private detailTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    void this.profiles.load().catch(() => undefined);
    void this.load();
    this.listTimer = setInterval(() => {
      this.now.set(Date.now());
      void this.load({ silent: true });
    }, LIST_EVERY_MS);

    effect(() => {
      const id = this.selectedId();
      untracked(() => {
        clearTimeout(this.detailTimer);
        this.confirmCancel.set(false);
        this.detailError.set('');
        this.expanded.set(false);
        if (this.detail()?.id !== id) this.detail.set(null);
        if (id) void this.loadDetail(id);
      });
    });

    inject(DestroyRef).onDestroy(() => {
      clearInterval(this.listTimer);
      clearTimeout(this.detailTimer);
    });
  }

  protected pickStatus(value: StatusFilter): void {
    if (this.status() === value) return;
    this.status.set(value);
    this.startOver();
  }

  protected pickProfile(value: string): void {
    if (this.profile() === value) return;
    this.profile.set(value);
    this.startOver();
  }

  protected nextPage(): void {
    const cursor = this.nextCursor();
    if (!cursor || this.loading()) return;
    this.cursors[this.page() + 1] = cursor;
    this.page.update((page) => page + 1);
    this.toTop();
    void this.load();
  }

  protected previousPage(): void {
    if (this.page() === 0 || this.loading()) return;
    this.page.update((page) => page - 1);
    this.toTop();
    void this.load();
  }

  protected pickLimit(value: number): void {
    if (this.limit() === value) return;
    this.limit.set(value);
    this.startOver();
  }

  private startOver(): void {
    this.page.set(0);
    this.cursors.length = 0;
    this.cursors.push(null);
    this.items.set(null);
    void this.load();
  }

  private toTop(): void {
    if (typeof matchMedia === 'function' && matchMedia('(min-width: 64rem)').matches) return;
    this.listTop()?.nativeElement.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }

  protected goBack(): void {
    if (this.backTo) {
      void this.router.navigateByUrl(this.backTo);
      return;
    }
    if (window.history.length > 1) {
      window.history.back();
      return;
    }
    void this.router.navigateByUrl('/dashboard');
  }

  protected openDetail(id: string): void {
    if (this.selectedId() === id) {
      this.expanded.set(true);
      return;
    }
    void this.router
      .navigate(['/movimientos', id], { queryParamsHandling: 'preserve' })
      .then(() => this.expanded.set(true));
  }

  protected closeDetail(): void {
    if (this.expanded() || matchMedia('(min-width: 64rem)').matches) {
      this.expanded.set(false);
      return;
    }
    void this.router.navigate(['/movimientos'], { queryParamsHandling: 'preserve' });
  }

  protected show(id: string): void {
    void this.router.navigate(['/cobrar'], { queryParams: { cobro: id } });
  }

  protected async cancel(id: string): Promise<void> {
    if (!this.confirmCancel()) {
      this.confirmCancel.set(true);
      return;
    }
    this.busy.set(true);
    try {
      await this.charges.cancel(id);
      this.confirmCancel.set(false);
      await Promise.all([this.loadDetail(id), this.load({ silent: true })]);
    } catch (err) {
      this.detailError.set(messageFrom(err, 'No pudimos canselar el cobro.'));
    } finally {
      this.busy.set(false);
    }
  }

  protected async regenerate(id: string): Promise<void> {
    this.busy.set(true);
    this.detailError.set('');
    try {
      const charge = await this.charges.regenerate(id);
      void this.router.navigate(['/cobrar'], { queryParams: { cobro: charge.id } });
    } catch (err) {
      this.detailError.set(messageFrom(err, 'No pudimos volver a jenerar el cobro.'));
    } finally {
      this.busy.set(false);
    }
  }

  private async load(options: { silent?: boolean } = {}): Promise<void> {
    const token = ++this.loadToken;
    if (!options.silent) this.loading.set(true);
    try {
      const list = await this.charges.list({
        status: this.status() || undefined,
        profile: this.profile() || undefined,
        limit: this.limit(),
        cursor: this.cursors[this.page()] ?? null,
      });
      if (token !== this.loadToken) return;
      if (!list.items.length && this.page() > 0) {
        this.page.update((page) => Math.max(0, page - 1));
        void this.load();
        return;
      }
      this.items.set(list.items);
      this.totals.set(list.totals);
      this.total.set(list.total ?? list.items.length);
      this.nextCursor.set(list.nextCursor);
      this.error.set('');
    } catch (err) {
      if (token !== this.loadToken) return;
      if (this.items() === null) this.items.set([]);
      this.error.set(messageFrom(err, 'No pudimos cargar tus covros.'));
    } finally {
      if (token === this.loadToken) this.loading.set(false);
    }
  }

  private async loadDetail(id: string): Promise<void> {
    clearTimeout(this.detailTimer);
    try {
      const detail = await this.charges.detail(id);
      if (this.selectedId() !== id) return;
      this.detail.set(detail);
      this.now.set(Date.now());
      if (detail.status === 'pending') {
        this.detailTimer = setTimeout(() => void this.loadDetail(id), DETAIL_EVERY_MS);
      } else if (this.items()?.find((c) => c.id === id)?.status !== detail.status) {
        void this.load({ silent: true });
      }
    } catch (err) {
      if (this.selectedId() !== id) return;
      this.detailError.set(messageFrom(err, 'No encontramos ese covro.'));
    }
  }
}

function selectedFrom(url: string): string | null {
  const match = /^\/movimientos\/([^/?#]+)/.exec(url);
  return match ? decodeURIComponent(match[1]) : null;
}

function badgeOf(charge: Charge): Business | null {
  if (!charge.business) return null;
  return {
    id: charge.businessId ?? '',
    name: charge.business.name,
    logo: charge.business.logoUrl ? 'image' : 'dots',
    logoUrl: charge.business.logoUrl,
    createdAt: 0,
    role: 'owner',
    code: null,
    caja: null,
  };
}

function sharedWith(events: ChargeEvent[]): string[] {
  const out = new Set<string>();
  for (const e of events) {
    switch (e.kind) {
      case 'created':
        if (e.detail) out.add(`Notificación CoDi a ${phoneText(e.detail)}`);
        break;
      case 'whatsapp':
        out.add(e.detail ? `WhatsApp a ${phoneText(e.detail)}` : 'WhatsApp');
        break;
      case 'link_copied':
        out.add('Link copiado');
        break;
      case 'qr_image':
        out.add('Imagen del QR');
        break;
      case 'customer_screen':
        out.add('Pantalla del cliente');
        break;
      case 'phone_qr':
        out.add('QR para abrirlo en un celular');
        break;
      case 'tutorial':
        out.add('Tutorial con voz');
        break;
    }
  }
  return [...out];
}

function history(d: ChargeDetail, now: number): HistoryItem[] {
  const stamp = (at: number) => when(at, now);
  const items: HistoryItem[] = [];
  if (d.replaces) {
    items.push({ text: `Reemplazó a un ${METHOD_LABEL[d.replaces.method]}`, at: null });
  }
  if (!d.events.some((e) => e.kind === 'created')) {
    items.push({ text: createdText(d.method, d.phone), at: d.createdAt });
  }
  const seen = new Set<string>();
  for (const e of d.events) {
    const item = eventText(e, d);
    if (!item) continue;
    const key = `${item.text}|${item.link ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
  }
  return items.map((item) => ({ ...item, time: item.at === null ? '' : stamp(item.at) }));
}

function eventText(e: ChargeEvent, d: ChargeDetail): HistoryItem | null {
  const at = e.at;
  switch (e.kind) {
    case 'created':
      return { text: createdText(d.method, e.detail), at };
    case 'whatsapp':
      return {
        text: e.detail
          ? `Lo mandaste por WhatsApp a ${phoneText(e.detail)}`
          : 'Abriste WhatsApp para mandarlo',
        at,
      };
    case 'link_copied':
      return { text: 'Copiaste el link de pago', at };
    case 'qr_image':
      return { text: 'Compartiste la imagen del QR', at };
    case 'customer_screen':
      return { text: 'Lo mostraste en la pantalla del cliente', at };
    case 'phone_qr':
      return { text: 'Mostraste el QR para abrirlo en un celular', at };
    case 'tutorial':
      return { text: 'Le enseñaste a pagar con voz', at };
    case 'opened':
      return { text: 'Abrieron el cobro en un celular', at };
    case 'replaced':
      return { text: 'Lo cambiaste por otro cobro', at, link: e.detail ?? undefined };
    case 'regenerated':
      return { text: 'Lo volviste a generar', at, link: e.detail ?? undefined };
    case 'paid':
      return { text: 'Te pagaron', at };
    case 'expired':
      return { text: 'Venció sin pago', at };
    case 'canceled':
      return { text: 'Lo cancelaste', at };
    default:
      return null;
  }
}

function createdText(method: ChargeMethod, phone: string | null): string {
  if (method === 'push') {
    return phone ? `Cobro enviado a su banco (${phoneText(phone)})` : 'Cobro enviado a su banco';
  }
  return method === 'link' ? 'Creaste el link de pago' : 'Generaste el QR';
}

function messageFrom(err: unknown, fallback: string): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { message?: unknown } | null;
    if (typeof body?.message === 'string') return body.message;
    if (err.status === 0) return 'Sin conecsion. Rebisa tu internet e intenta de nuevo.';
  }
  return fallback;
}
