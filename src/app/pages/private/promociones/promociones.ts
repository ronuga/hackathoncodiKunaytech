import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { moneyFromCents } from '../../../core/charges/charge-format';
import { ProfilesService } from '../../../core/profiles/profiles.service';
import {
  DAY_LABELS,
  type PromotionDesign,
  type PromotionKind,
  type PromotionView,
  type PromotionsOverview,
  PromotionsService,
  emptyPromotion,
  scheduleText,
} from '../../../core/promotions/promotions';
import { DialogService } from '../../../shared/dialog/dialog.service';

function messageFrom(err: unknown, fallback: string): string {
  if (err instanceof HttpErrorResponse) {
    const message = (err.error as { message?: unknown } | null)?.message;
    if (typeof message === 'string' && message.trim()) return message;
  }
  return fallback;
}

const KINDS: Array<{ kind: PromotionKind; label: string; hint: string }> = [
  { kind: 'percent', label: '% de descuento', hint: 'Ej. 15% en toda la tienda' },
  { kind: 'amount', label: '$ de descuento', hint: 'Ej. $50 menos desde $300' },
];

const IDEAS: Array<{ title: string; text: string; design: Partial<PromotionDesign> }> = [
  {
    title: 'Happy hour',
    text: '20% viernes de 5 a 7 p.m.',
    design: {
      name: 'Happy hour',
      kind: 'percent',
      percent: 20,
      schedule: { days: [5], from: '17:00', to: '19:00' },
    },
  },
  {
    title: 'Bienvenida CoDi',
    text: '$50 en su 2.ª compra',
    design: {
      name: 'Gracias por tu primera compra',
      kind: 'amount',
      amountCents: 5000,
      minCents: 20000,
      access: 'reward',
      rewardAfter: 'first',
      rewardDays: 30,
    },
  },
  {
    title: 'Cupón para redes',
    text: 'AMIGOS: 10% con código',
    design: {
      name: 'Cupón AMIGOS',
      kind: 'percent',
      percent: 10,
      access: 'code',
      code: 'AMIGOS',
    },
  },
];

const toDateInput = (ms: number | null) => {
  if (!ms) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

@Component({
  selector: 'app-promociones',
  imports: [RouterLink, NgTemplateOutlet],
  templateUrl: './promociones.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .promo-backdrop {
      position: fixed;
      inset: 0;
      z-index: 50;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      background: rgb(11 13 12 / 0.4);
      backdrop-filter: blur(2px);
    }
    .promo-sheet {
      display: flex;
      flex-direction: column;
      gap: 20px;
      width: 100%;
      max-width: 620px;
      max-height: 94dvh;
      overflow-y: auto;
      background: #fff;
      border-radius: 28px 28px 0 0;
      padding: 24px 24px 32px;
    }
    @media (min-width: 640px) {
      .promo-backdrop {
        align-items: center;
        padding: 20px;
      }
      .promo-sheet {
        border-radius: 28px;
        padding: 32px;
      }
    }
  `,
})
export class Promociones {
  private readonly api = inject(PromotionsService);
  private readonly profiles = inject(ProfilesService);
  private readonly dialog = inject(DialogService);

  protected readonly fixedId = inject(ActivatedRoute).snapshot.paramMap.get('id');
  protected readonly businesses = computed(() =>
    this.fixedId
      ? this.profiles.businesses().filter((b) => b.id === this.fixedId)
      : this.profiles.businesses(),
  );
  protected readonly selected = signal<string | null>(null);
  protected readonly business = computed(
    () =>
      this.businesses().find(
        (b) =>
          b.id ===
          (this.fixedId ??
            this.selected() ??
            (this.businesses().length === 1 ? this.businesses()[0].id : null)),
      ) ?? null,
  );
  protected readonly overviews = signal<Record<string, PromotionsOverview>>({});
  protected readonly money = moneyFromCents;
  protected readonly kinds = KINDS;
  protected readonly ideas = IDEAS;
  protected readonly dayLabels = DAY_LABELS;
  protected readonly scheduleText = scheduleText;

  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly busy = signal(false);
  protected readonly data = computed<PromotionsOverview | null>(() => {
    const id = this.business()?.id;
    return id ? (this.overviews()[id] ?? null) : null;
  });
  protected readonly promotions = computed(() => this.data()?.promotions ?? []);
  protected readonly canEdit = computed(() => this.data()?.canEdit ?? false);
  protected readonly totals = computed(() =>
    this.promotions().reduce(
      (t, p) => ({
        uses: t.uses + p.stats.uses,
        sales: t.sales + p.stats.salesCents,
        discount: t.discount + p.stats.discountCents,
      }),
      { uses: 0, sales: 0, discount: 0 },
    ),
  );

  protected readonly editing = signal<{ id: string | null; design: PromotionDesign } | null>(null);
  protected readonly formError = signal('');
  protected readonly design = computed(() => this.editing()?.design ?? emptyPromotion());
  protected readonly preview = computed(() => this.describe(this.design()));
  protected readonly daySummary = computed(() => {
    const days = this.design().schedule.days;
    return days.length
      ? `Se aplica: ${days.map((day) => DAY_LABELS[day]).join(', ')}`
      : 'Sin días marcados: todos los días.';
  });

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    try {
      await this.profiles.load();
      const list = this.businesses();
      const loaded = await Promise.all(list.map((b) => this.api.overview(b.id)));
      this.overviews.set(Object.fromEntries(list.map((b, i) => [b.id, loaded[i]])));
      this.error.set('');
    } catch (err) {
      this.error.set(messageFrom(err, 'No pudimos cargar tus promosiones.'));
    } finally {
      this.loading.set(false);
    }
  }

  private store(overview: PromotionsOverview): void {
    const id = this.business()?.id;
    if (id) this.overviews.update((all) => ({ ...all, [id]: overview }));
  }

  protected choose(id: string | null): void {
    this.selected.set(id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  protected overviewOf(id: string): PromotionsOverview | null {
    return this.overviews()[id] ?? null;
  }

  protected liveCount(id: string): number {
    return this.overviews()[id]?.promotions.filter((p) => p.liveNow).length ?? 0;
  }

  protected startNew(idea?: Partial<PromotionDesign>): void {
    this.formError.set('');
    this.editing.set({ id: null, design: { ...emptyPromotion(), ...idea } });
  }

  protected edit(promo: PromotionView): void {
    const { id, ...rest } = promo;
    const design: PromotionDesign = {
      name: rest.name,
      kind: rest.kind,
      percent: rest.percent || 10,
      amountCents: rest.amountCents || 5000,
      buy: rest.buy || 2,
      pay: rest.pay || 1,
      scope: rest.scope,
      targets: [...rest.targets],
      minCents: rest.minCents,
      access: rest.access,
      code: rest.code,
      rewardAfter: rest.rewardAfter,
      rewardDays: rest.rewardDays,
      channels: { ...rest.channels },
      schedule: { ...rest.schedule, days: [...rest.schedule.days] },
      startsAt: rest.startsAt,
      endsAt: rest.endsAt,
      maxUses: rest.maxUses,
    };
    this.formError.set('');
    this.editing.set({ id, design });
  }

  protected patch(change: Partial<PromotionDesign>): void {
    this.editing.update((e) => (e ? { ...e, design: { ...e.design, ...change } } : e));
  }

  protected setPesos(field: 'amountCents' | 'minCents', raw: string): void {
    const n = Number(raw);
    this.patch({ [field]: Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0 });
  }

  protected toggleDay(day: number): void {
    const days = this.design().schedule.days;
    this.patch({
      schedule: {
        ...this.design().schedule,
        days: days.includes(day)
          ? days.filter((d) => d !== day)
          : [...days, day].sort((a, b) => a - b),
      },
    });
  }

  protected toggleHours(on: boolean): void {
    this.patch({
      schedule: {
        ...this.design().schedule,
        from: on ? '17:00' : null,
        to: on ? '19:00' : null,
      },
    });
  }

  protected setHour(field: 'from' | 'to', value: string): void {
    this.patch({ schedule: { ...this.design().schedule, [field]: value || null } });
  }

  protected setDate(field: 'startsAt' | 'endsAt', value: string): void {
    if (!value) return this.patch({ [field]: null });
    const [y, m, d] = value.split('-').map(Number);
    const at =
      field === 'endsAt' ? new Date(y, m - 1, d + 1).getTime() : new Date(y, m - 1, d).getTime();
    this.patch({ [field]: at });
  }

  protected dateValue(field: 'startsAt' | 'endsAt'): string {
    const at = this.design()[field];
    return toDateInput(field === 'endsAt' && at ? at - 1 : at);
  }

  protected async save(): Promise<void> {
    const business = this.business();
    const editing = this.editing();
    if (!business || !editing || this.busy()) return;
    this.busy.set(true);
    this.formError.set('');
    try {
      this.store(
        editing.id
          ? await this.api.update(editing.id, { promotion: editing.design })
          : await this.api.create(business.id, editing.design),
      );
      this.editing.set(null);
    } catch (err) {
      this.formError.set(messageFrom(err, 'No pudimos guardar la promosion.'));
    } finally {
      this.busy.set(false);
    }
  }

  protected async toggle(promo: PromotionView): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      this.store(await this.api.update(promo.id, { active: !promo.active }));
    } catch (err) {
      this.error.set(messageFrom(err, 'No pudimos canbiar la promosion.'));
    } finally {
      this.busy.set(false);
    }
  }

  protected async archive(promo: PromotionView): Promise<void> {
    const ok = await this.dialog.confirm({
      title: `¿Quitar «${promo.name}»?`,
      message: 'Deja de aplicarse. Sus números se quedan en los cobros que ya la usaron.',
      confirmText: 'Quitar',
      danger: true,
    });
    if (!ok) return;
    try {
      this.store(await this.api.archive(promo.id));
    } catch (err) {
      this.error.set(messageFrom(err, 'No pudimos quitar la promosion.'));
    }
  }

  protected whatsapp(promo: PromotionView): string {
    const lines = [`*${promo.name}* en ${this.business()?.name ?? ''}`, promo.text];
    const when = scheduleText(promo.schedule);
    if (when) lines.push(when);
    if (promo.endsAt) lines.push(`Hasta el ${this.day(promo.endsAt - 1)}`);
    if (promo.access === 'code' && promo.code) lines.push(`Usa el código *${promo.code}*`);
    lines.push('Paga con CoDi desde la app de tu banco.');
    return `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
  }

  protected status(promo: PromotionView): { label: string; tone: string } {
    if (!promo.active) return { label: 'En pausa', tone: 'bg-soft text-muted' };
    if (promo.endsAt && Date.now() >= promo.endsAt)
      return { label: 'Terminó', tone: 'bg-soft text-muted' };
    if (promo.liveNow) return { label: 'Corriendo ahora', tone: 'bg-[#dcfbee] text-forest' };
    return { label: 'Fuera de horario', tone: 'bg-[#fff4d6] text-[#6b4a00]' };
  }

  protected accessLabel(promo: PromotionDesign): string {
    if (promo.access === 'code') return `Código ${promo.code ?? ''}`;
    if (promo.access === 'reward')
      return promo.rewardAfter === 'first' ? 'Premio tras 1.ª compra' : 'Premio en cada compra';
    return 'Automática';
  }

  protected day(at: number): string {
    return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short' }).format(at);
  }

  private describe(d: PromotionDesign): string {
    const what = {
      percent: `${d.percent}% de descuento`,
      amount: `${this.money(d.amountCents)} menos`,
      nxm: `${d.buy}x${d.pay}`,
      price: `Precio especial de ${this.money(d.amountCents)}`,
      shipping: 'Envío gratis',
    }[d.kind];
    const min = d.minCents ? ` en compras desde ${this.money(d.minCents)}` : '';
    const how =
      d.access === 'code'
        ? ` con el código ${d.code || '…'}`
        : d.access === 'reward'
          ? d.rewardAfter === 'first'
            ? ', como premio en su siguiente visita después de su primera compra'
            : ', como premio en su siguiente visita'
          : '';
    const when = scheduleText(d.schedule);
    return `${what}${min}${how}${when ? ` · ${when}` : ''}`;
  }
}
