import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { SessionUser } from './session-user';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private loaded = false;

  readonly user = signal<SessionUser | null>(null);
  readonly demo = signal(false);

  async loadSession(force = false): Promise<SessionUser | null> {
    if (this.loaded && !force) return this.user();
    try {
      this.user.set(await firstValueFrom(this.http.get<SessionUser>('/api/auth/me')));
    } catch {
      this.user.set(null);
    }
    this.loaded = true;
    return this.user();
  }

  async updateProfile(profile: { name: string; usePicture: boolean }): Promise<SessionUser> {
    const user = await firstValueFrom(this.http.patch<SessionUser>('/api/auth/me', profile));
    this.user.set(user);
    return user;
  }

  async logout(): Promise<void> {
    try {
      await firstValueFrom(this.http.post<void>('/api/auth/logout', null));
    } finally {
      this.demo.set(false);
      this.user.set(null);
      this.loaded = true;
    }
  }
}
