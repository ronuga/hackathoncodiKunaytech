import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { PeyAccountService } from '../../../core/pey/pey-account.service';
import { qrMatrix } from '../../../core/pey/qr-matrix';
import { placeDots } from '../../../core/profiles/dots-logo';
import { prepareLogo } from '../../../core/profiles/logo-image';
import { ProfilesService, type BusinessDraft } from '../../../core/profiles/profiles.service';

type LogoChoice = 'dots' | 'image';

@Component({
  selector: 'app-negocio',
  imports: [RouterLink],
  templateUrl: './negocio.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Negocio {
  private readonly profiles = inject(ProfilesService);
  private readonly pey = inject(PeyAccountService);
  private readonly router = inject(Router);

  private readonly params = toSignal(inject(ActivatedRoute).paramMap);
  protected readonly id = computed(() => this.params()?.get('id') ?? undefined);

  protected readonly account = this.pey.account;
  protected readonly editing = computed(() => !!this.id());
  protected readonly backUrl = computed(() =>
    this.id() ? `/negocios/${this.id()}/inicio` : '/perfiles',
  );
  protected readonly business = computed(
    () => this.profiles.businesses().find((b) => b.id === this.id()) ?? null,
  );
  protected readonly notFound = computed(
    () => this.editing() && this.profiles.profiles() !== null && !this.business(),
  );

  protected readonly name = signal('');
  protected readonly logoChoice = signal<LogoChoice>('dots');
  protected readonly upload = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly preparing = signal(false);
  protected readonly confirmDelete = signal(false);
  protected readonly error = signal('');

  protected readonly shownName = computed(() => this.name().trim() || 'Tu negocio');
  protected readonly imageSrc = computed(() =>
    this.logoChoice() === 'image' ? (this.upload() ?? this.business()?.logoUrl ?? null) : null,
  );
  protected readonly preview = qrMatrix('https://cobra.mx/vista-previa');
  protected readonly logoBox = (() => {
    const side = Math.round(this.preview.size * 0.26) | 1;
    return { side, at: (this.preview.size - side) / 2 };
  })();
  protected readonly placed = computed(() =>
    placeDots(this.shownName(), this.logoBox.at, this.logoBox.side),
  );
  protected readonly canSave = computed(
    () =>
      this.name().trim().length >= 2 &&
      !this.busy() &&
      !this.preparing() &&
      (this.logoChoice() === 'dots' || !!this.imageSrc()),
  );

  private filled = false;

  constructor() {
    void this.profiles
      .load()
      .then(() => this.fill())
      .catch(() => undefined);
    if (this.account() === null) void this.pey.get().catch(() => undefined);
  }

  private fill(): void {
    const business = this.business();
    if (this.filled || !business) return;
    this.filled = true;
    this.name.set(business.name);
    this.logoChoice.set(business.logo);
  }

  protected onName(event: Event): void {
    this.name.set((event.target as HTMLInputElement).value.slice(0, 40));
    this.error.set('');
  }

  protected useDots(): void {
    this.logoChoice.set('dots');
    this.error.set('');
  }

  protected async onFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.error.set('');
    this.preparing.set(true);
    try {
      this.upload.set(await prepareLogo(file));
      this.logoChoice.set('image');
    } catch (err) {
      this.error.set((err as Error).message);
    } finally {
      this.preparing.set(false);
    }
  }

  protected async save(): Promise<void> {
    if (!this.canSave()) return;
    this.busy.set(true);
    this.error.set('');
    const draft: BusinessDraft = { name: this.name().trim() };
    if (this.logoChoice() === 'dots') {
      if (!this.editing() || this.business()?.logo === 'image') draft.logo = null;
    } else if (this.upload()) {
      draft.logo = this.upload();
    }
    try {
      const id = this.id();
      if (id) {
        await this.profiles.update(id, draft);
      } else {
        const created = await this.profiles.create(draft);
        await this.profiles.setActive(created.id);
      }
      await this.router.navigateByUrl(id ? `/negocios/${id}/inicio` : '/perfiles');
    } catch (err) {
      this.error.set(messageFrom(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async remove(): Promise<void> {
    const id = this.id();
    if (!id) return;
    if (!this.confirmDelete()) {
      this.confirmDelete.set(true);
      return;
    }
    this.busy.set(true);
    try {
      await this.profiles.remove(id);
      await this.router.navigateByUrl('/perfiles');
    } catch (err) {
      this.error.set(messageFrom(err));
      this.confirmDelete.set(false);
    } finally {
      this.busy.set(false);
    }
  }
}

function messageFrom(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { message?: unknown } | null;
    if (typeof body?.message === 'string') return body.message;
    if (err.status === 0) return 'Sin conecsion. Rebisa tu internet e intenta de nuevo.';
  }
  return 'No pudimos guardar el negosio. Intenta de nuevo.';
}
