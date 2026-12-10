import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { PeyAccountService } from '../../../core/pey/pey-account.service';
import { HttpErrorResponse } from '@angular/common/http';
import {
  PERSONAL,
  ProfilesService,
  ROLE_LABEL,
  type Business,
} from '../../../core/profiles/profiles.service';
import { ProfileBadge } from '../../../shared/profile-badge/profile-badge';

interface ProfileCard {
  id: string;
  name: string;
  business: Business | null;
}

@Component({
  selector: 'app-perfiles',
  imports: [RouterLink, ProfileBadge],
  templateUrl: './perfiles.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Perfiles {
  private readonly profiles = inject(ProfilesService);
  private readonly pey = inject(PeyAccountService);
  private readonly router = inject(Router);

  protected readonly user = inject(AuthService).user;
  protected readonly account = this.pey.account;
  protected readonly activeId = this.profiles.activeId;
  protected readonly loaded = computed(() => this.profiles.profiles() !== null);
  protected readonly error = signal('');
  protected readonly switching = signal<string | null>(null);
  protected readonly roleLabel = ROLE_LABEL;
  protected readonly invitations = this.profiles.invitations;
  protected readonly code = signal('');
  protected readonly joining = signal(false);
  protected readonly joinMessage = signal<{ ok: boolean; text: string } | null>(null);

  protected readonly cards = computed<ProfileCard[]>(() => [
    { id: PERSONAL, name: this.user()?.name ?? 'Invitado', business: null },
    ...this.profiles.businesses().map((b) => ({ id: b.id, name: b.name, business: b })),
  ]);

  protected readonly accountLabel = computed(() => {
    const account = this.account();
    if (!account?.connected) return '';
    return account.last4 ? `${account.alias} ••${account.last4}` : (account.alias ?? '');
  });

  constructor() {
    void this.profiles.load().catch(() => this.error.set('No se pudo cargar tus perfiles.'));
    if (this.user() && this.account() === null) void this.pey.get().catch(() => undefined);
  }

  protected onCode(event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = input.value
      .toUpperCase()
      .replace(/[^0-9A-Z-]/g, '')
      .slice(0, 10);
    input.value = value;
    this.code.set(value);
    this.joinMessage.set(null);
  }

  protected async join(): Promise<void> {
    if (!this.code() || this.joining()) return;
    this.joining.set(true);
    try {
      const { business } = await this.profiles.join(this.code());
      this.code.set('');
      this.joinMessage.set({
        ok: true,
        text: `Listo: le avisamos a ${business}. Cuando te acepten, aparece aquí.`,
      });
    } catch (err) {
      const body = err instanceof HttpErrorResponse ? (err.error as { message?: unknown }) : null;
      this.joinMessage.set({
        ok: false,
        text: typeof body?.message === 'string' ? body.message : 'No pudimos mandar tu solisitud.',
      });
    } finally {
      this.joining.set(false);
    }
  }

  protected async choose(id: string): Promise<void> {
    this.error.set('');
    this.switching.set(id);
    try {
      if (id !== this.activeId()) await this.profiles.setActive(id);
      await this.router.navigateByUrl(id === PERSONAL ? '/dashboard' : `/negocios/${id}/inicio`);
    } catch {
      this.error.set('No pudimos canbiar de perfil. Intenta de nuevo.');
    } finally {
      this.switching.set(null);
    }
  }
}
