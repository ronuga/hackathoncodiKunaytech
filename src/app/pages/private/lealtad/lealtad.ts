import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  DEFAULT_DESIGN,
  type LoyaltyMilestone,
  MAX_MILESTONES,
  type LoyaltyDesign,
  type LoyaltyProgress,
  LoyaltyService,
  STAMP_PATHS,
  type StampIcon,
} from '../../../core/loyalty/loyalty';
import { ProfilesService } from '../../../core/profiles/profiles.service';
import { DialogService } from '../../../shared/dialog/dialog.service';
import { LoyaltyCard } from '../../../shared/loyalty-card/loyalty-card';

const COLORS = [
  '#5ef2b6',
  '#0b0d0c',
  '#f9dde3',
  '#fbe7c6',
  '#dcefe4',
  '#c9dcff',
  '#e6d9ff',
  '#a8322a',
];
const ICONS: Array<{ id: StampIcon; label: string }> = [
  { id: 'check', label: 'Palomita' },
  { id: 'star', label: 'Estrella' },
  { id: 'heart', label: 'Corazón' },
  { id: 'cup', label: 'Taza' },
  { id: 'bag', label: 'Bolsa' },
  { id: 'gift', label: 'Regalo' },
];

@Component({
  selector: 'app-lealtad',
  imports: [RouterLink, LoyaltyCard],
  templateUrl: './lealtad.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Lealtad {
  private readonly loyalty = inject(LoyaltyService);
  private readonly profiles = inject(ProfilesService);
  private readonly dialog = inject(DialogService);

  protected readonly business = this.profiles.activeBusiness;
  protected readonly colors = COLORS;
  protected readonly icons = ICONS;
  protected readonly paths = STAMP_PATHS;
  protected readonly stampChoices = [5, 8, 10, 12];
  protected readonly maxMilestones = MAX_MILESTONES;
  protected readonly milestoneSlots = computed(() =>
    Array.from({ length: this.design().stamps - 1 }, (_, i) => i + 1),
  );

  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly saving = signal(false);
  protected readonly saved = signal(false);
  protected readonly canEdit = signal(false);
  protected readonly design = signal<LoyaltyDesign>({ ...DEFAULT_DESIGN });
  protected readonly active = signal(false);
  protected readonly exists = signal(false);
  protected readonly customers = signal<LoyaltyProgress[]>([]);
  protected readonly redeeming = signal('');
  protected readonly ready = computed(
    () => this.customers().filter((c) => c.available > 0 || c.pending.length > 0).length,
  );
  protected readonly sample = computed(() => Math.max(1, Math.round(this.design().stamps * 0.6)));

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      await this.profiles.load();
      const business = this.business();
      if (!business) return;
      const overview = await this.loyalty.overview(business.id);
      this.canEdit.set(overview.canEdit);
      this.customers.set(overview.customers);
      if (overview.program) {
        this.design.set(overview.program.design);
        this.active.set(overview.program.active);
        this.exists.set(true);
      } else {
        this.design.set({
          ...DEFAULT_DESIGN,
          title: `Cliente frecuente ${business.name}`.slice(0, 40),
        });
      }
    } catch {
      this.error.set('No pudimos cargar tu tarjeta de lealtad. Intenta de nuebo.');
    } finally {
      this.loading.set(false);
    }
  }

  protected patch(change: Partial<LoyaltyDesign>): void {
    this.design.update((d) => ({ ...d, ...change }));
    this.saved.set(false);
  }

  protected taken(at: number, index: number): boolean {
    return this.design().rewards.some((m, i) => i !== index && m.at === at);
  }

  protected addMilestone(): void {
    const d = this.design();
    const used = new Set(d.rewards.map((m) => m.at));
    const free = this.milestoneSlots().filter((n) => !used.has(n));
    if (!free.length) return;
    const half = Math.ceil(d.stamps / 2);
    const at = free.reduce((a, b) => (Math.abs(b - half) < Math.abs(a - half) ? b : a));
    this.setMilestones([...d.rewards, { at, reward: '' }]);
  }

  protected updateMilestone(index: number, change: Partial<LoyaltyMilestone>): void {
    this.setMilestones(
      this.design().rewards.map((m, i) => (i === index ? { ...m, ...change } : m)),
    );
  }

  protected removeMilestone(index: number): void {
    this.setMilestones(this.design().rewards.filter((_, i) => i !== index));
  }

  private setMilestones(rewards: LoyaltyMilestone[]): void {
    this.patch({ rewards: [...rewards].sort((a, b) => a.at - b.at) });
  }

  protected setMin(value: string): void {
    const n = Number(value);
    this.patch({ minCents: Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0 });
  }

  protected toggleActive(): void {
    this.active.update((v) => !v);
    this.saved.set(false);
  }

  protected async save(): Promise<void> {
    const business = this.business();
    if (!business || this.saving()) return;
    if (!this.design().reward.trim()) {
      this.error.set('Escrive el premio que ganan tus clientes.');
      return;
    }
    const blank = this.design().rewards.find((m) => !m.reward.trim());
    if (blank) {
      this.error.set(`Escrive el premio del sello ${blank.at}.`);
      return;
    }
    this.saving.set(true);
    this.error.set('');
    try {
      const overview = await this.loyalty.save(business.id, this.design(), this.active());
      if (overview.program) this.design.set(overview.program.design);
      this.customers.set(overview.customers);
      this.exists.set(true);
      this.saved.set(true);
    } catch {
      this.error.set('No pudimos guardar la tarjeta. Intenta de nuebo.');
    } finally {
      this.saving.set(false);
    }
  }

  protected async redeem(
    customer: LoyaltyProgress,
    milestone?: { at: number; cycle: number; reward: string },
  ): Promise<void> {
    const business = this.business();
    if (!business) return;
    const ok = await this.dialog.confirm({
      title: `¿Entregar ${milestone ? 'el premio del sello ' + milestone.at : 'el premio'} a ${customer.customerId}?`,
      message: milestone
        ? `${milestone.reward}. Sus sellos no cambian.`
        : `${this.design().reward}. Se cierra su tarjeta y empieza una nueva.`,
      confirmText: 'Entregar premio',
    });
    if (!ok) return;
    this.redeeming.set(customer.customerId);
    try {
      const progress = await this.loyalty.redeem(
        business.id,
        customer.customerId,
        milestone ? { at: milestone.at, cycle: milestone.cycle } : undefined,
      );
      this.customers.update((list) =>
        list.map((c) => (c.customerId === progress.customerId ? progress : c)),
      );
    } catch {
      this.error.set('No pudimos canjear el premio. Intenta de nuebo.');
    } finally {
      this.redeeming.set('');
    }
  }

  protected dots(customer: LoyaltyProgress): boolean[] {
    return Array.from({ length: this.design().stamps }, (_, i) => i < customer.current);
  }

  protected when(at: number | null): string {
    if (!at) return '';
    return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short' }).format(at);
  }
}
