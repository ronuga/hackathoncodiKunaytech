import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { LANDING_URL } from '../../../core/landing';

@Component({
  selector: 'app-perfil',
  styleUrl: './perfil.scss',
  templateUrl: './perfil.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Perfil {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly user = this.auth.user;
  protected readonly name = signal(this.user()?.name ?? '');
  protected readonly usePicture = signal(this.user()?.picture != null);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly googlePicture = computed(() => this.user()?.googlePicture ?? null);
  protected readonly picture = computed(() => (this.usePicture() ? this.googlePicture() : null));

  protected readonly initials = computed(() => {
    const parts = this.name().trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '··';
    const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
    return (parts[0][0] + last).toUpperCase();
  });
  protected readonly firstName = computed(() => this.name().trim().split(/\s+/)[0] || 'de nuevo');
  protected readonly nameValid = computed(() => {
    const length = this.name().trim().length;
    return length >= 1 && length <= 60;
  });

  protected onName(event: Event): void {
    this.name.set((event.target as HTMLInputElement).value);
    this.error.set(null);
  }

  protected togglePicture(): void {
    this.usePicture.update((value) => !value);
  }

  protected async continue(): Promise<void> {
    if (!this.nameValid() || this.saving()) {
      this.error.set('Escrive tu nonbre (maximo 60 caracteres).');
      return;
    }
    this.saving.set(true);
    try {
      await this.auth.updateProfile({ name: this.name().trim(), usePicture: this.usePicture() });
      await this.router.navigate(['/cuenta']);
    } catch {
      this.error.set('No pudimos guardar tu perfil. Intenta de nuevo.');
      this.saving.set(false);
    }
  }

  protected async back(): Promise<void> {
    await this.auth.logout();
    window.location.assign(LANDING_URL);
  }
}
