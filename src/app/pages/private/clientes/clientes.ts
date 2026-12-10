import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { moneyFromCents } from '../../../core/charges/charge-format';
import {
  type CustomerSegment,
  type CustomerView,
  type CustomersGroup,
  type CustomersOverview,
  CustomersService,
} from '../../../core/customers/customers';
import { ProfilesService } from '../../../core/profiles/profiles.service';

type Filter = 'todos' | CustomerSegment;
type Sort = 'gasto' | 'visitas' | 'recientes';

const SEGMENTS: Record<CustomerSegment, { label: string; tone: string }> = {
  frecuente: { label: 'Frecuente', tone: 'bg-[#dcfbee] text-forest' },
  nuevo: { label: 'Nuevo', tone: 'bg-[#e6efff] text-[#1d4ed8]' },
  dormido: { label: 'No ha vuelto', tone: 'bg-[#fff4d6] text-[#6b4a00]' },
  ocasional: { label: 'Ocasional', tone: 'bg-soft text-muted' },
};

@Component({
  selector: 'app-clientes',
  imports: [RouterLink, NgTemplateOutlet],
  templateUrl: './clientes.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Clientes {
  private readonly api = inject(CustomersService);
  private readonly profiles = inject(ProfilesService);

  protected readonly fixedId = inject(ActivatedRoute).snapshot.paramMap.get('id');
  protected readonly business = computed(() =>
    this.fixedId
      ? (this.profiles.businesses().find((b) => b.id === this.fixedId) ?? null)
      : this.profiles.activeBusiness(),
  );
  protected readonly money = moneyFromCents;
  protected readonly Math = Math;

  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly groups = signal<CustomersGroup[]>([]);
  protected readonly selected = signal<string | null>(null);
  protected readonly selectedGroup = computed(
    () => this.groups().find((g) => g.businessId === (this.fixedId ?? this.selected())) ?? null,
  );
  protected readonly data = computed<CustomersOverview | null>(() => this.selectedGroup());
  protected readonly overall = computed(() => {
    const groups = this.groups();
    return {
      customers: new Set(groups.flatMap((g) => g.customers.map((c) => c.id))).size,
      spentCents: groups.reduce((s, g) => s + g.customers.reduce((t, c) => t + c.spentCents, 0), 0),
      sleeping: groups.reduce((s, g) => s + g.summary.sleeping, 0),
    };
  });
  protected readonly filter = signal<Filter>('todos');
  protected readonly sort = signal<Sort>('gasto');
  protected readonly query = signal('');

  protected readonly filters = computed(() => {
    const list = this.data()?.customers ?? [];
    const count = (s: CustomerSegment) => list.filter((c) => c.segment === s).length;
    return [
      { id: 'todos' as Filter, label: 'Todos', count: list.length },
      { id: 'frecuente' as Filter, label: 'Frecuentes', count: count('frecuente') },
      { id: 'nuevo' as Filter, label: 'Nuevos', count: count('nuevo') },
      { id: 'dormido' as Filter, label: 'No han vuelto', count: count('dormido') },
      { id: 'ocasional' as Filter, label: 'Ocasionales', count: count('ocasional') },
    ];
  });

  private readonly ranks = computed(
    () => new Map((this.data()?.customers ?? []).map((c, i) => [c.id, i + 1])),
  );

  protected readonly shown = computed(() => {
    const q = this.query().trim().toLowerCase();
    const list = (this.data()?.customers ?? []).filter(
      (c) =>
        (this.filter() === 'todos' || c.segment === this.filter()) &&
        (!q ||
          c.id.toLowerCase().includes(q) ||
          (c.name ?? '').toLowerCase().includes(q) ||
          (c.bank ?? '').toLowerCase().includes(q)),
    );
    const by: Record<Sort, (a: CustomerView, b: CustomerView) => number> = {
      gasto: (a, b) => b.spentCents - a.spentCents,
      visitas: (a, b) => b.visits - a.visits || b.spentCents - a.spentCents,
      recientes: (a, b) => b.lastAt - a.lastAt,
    };
    return [...list].sort(by[this.sort()]);
  });

  protected readonly maxSpent = computed(() =>
    Math.max(1, ...(this.data()?.customers ?? []).map((c) => c.spentCents)),
  );

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    try {
      await this.profiles.load();
      if (this.fixedId) {
        const business = this.business();
        if (!business) return;
        const one = await this.api.list(business.id);
        this.groups.set([
          { ...one, businessId: business.id, name: business.name, logoUrl: business.logoUrl },
        ]);
      } else {
        this.groups.set((await this.api.all()).groups);
      }
      this.error.set('');
    } catch (err) {
      const message =
        err instanceof HttpErrorResponse
          ? (err.error as { message?: unknown } | null)?.message
          : null;
      this.error.set(
        typeof message === 'string' && message ? message : 'No se pudo cargar tus clientes.',
      );
    } finally {
      this.loading.set(false);
    }
  }

  protected choose(id: string | null): void {
    this.selected.set(id);
    this.filter.set('todos');
    this.query.set('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  protected spentOf(group: CustomersGroup): number {
    return group.customers.reduce((s, c) => s + c.spentCents, 0);
  }

  protected segment(c: CustomerView): { label: string; tone: string } {
    return SEGMENTS[c.segment];
  }

  protected rank(id: string): number {
    return this.ranks().get(id) ?? 0;
  }

  protected setSort(value: string): void {
    this.sort.set(value === 'visitas' || value === 'recientes' ? value : 'gasto');
  }

  protected ago(at: number): string {
    const days = Math.floor((Date.now() - at) / 86_400_000);
    if (days <= 0) return 'hoy';
    if (days === 1) return 'ayer';
    if (days < 30) return `hace ${days} días`;
    const months = Math.floor(days / 30);
    return months === 1 ? 'hace 1 mes' : `hace ${months} meses`;
  }

  protected initials(c: CustomerView): string {
    if (c.name) {
      return c.name
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase() ?? '')
        .join('');
    }
    return c.id.replace('CL-', '').slice(0, 2);
  }
}
