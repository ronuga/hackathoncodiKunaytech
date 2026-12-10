import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AuthService } from '../../../core/auth/auth.service';
import { ProfilesService, ROLE_LABEL } from '../../../core/profiles/profiles.service';
import { ProfileBadge } from '../../../shared/profile-badge/profile-badge';

@Component({
  selector: 'app-invitacion',
  imports: [RouterLink, ProfileBadge],
  templateUrl: './invitacion.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Invitacion {
  private readonly profiles = inject(ProfilesService);
  private readonly router = inject(Router);
  protected readonly user = inject(AuthService).user;
  protected readonly roleLabel = ROLE_LABEL;

  private readonly id = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id') ?? '')),
    { initialValue: '' },
  );
  protected readonly loaded = computed(() => this.profiles.profiles() !== null);
  protected readonly invitation = computed(
    () => this.profiles.invitations().find((i) => i.id === this.id()) ?? null,
  );
  protected readonly badge = computed(() => {
    const inv = this.invitation();
    return inv
      ? {
          ...inv.business,
          logo: inv.business.logoUrl ? ('image' as const) : ('dots' as const),
          createdAt: 0,
          role: inv.role,
          code: null,
          caja: inv.caja,
        }
      : null;
  });
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  constructor() {
    void this.profiles.load(true).catch(() => this.error.set('No pudimos cargar la invitasion.'));
  }

  protected async accept(): Promise<void> {
    const inv = this.invitation();
    if (!inv || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.profiles.acceptInvitation(inv.id);
      await this.router.navigate(['/negocios', inv.business.id, 'inicio']);
    } catch (err) {
      this.error.set(messageFrom(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async decline(): Promise<void> {
    const inv = this.invitation();
    if (!inv || this.busy()) return;
    this.busy.set(true);
    try {
      await this.profiles.declineInvitation(inv.id);
      await this.router.navigateByUrl('/dashboard');
    } catch (err) {
      this.error.set(messageFrom(err));
    } finally {
      this.busy.set(false);
    }
  }
}

function messageFrom(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const body = err.error as { message?: unknown } | null;
    if (typeof body?.message === 'string') return body.message;
  }
  return 'No pudimos responder la invitasion. Intenta de nuevo.';
}
