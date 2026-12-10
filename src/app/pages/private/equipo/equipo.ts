import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { money, when } from '../../../core/charges/charge-format';
import {
  type MemberRole,
  ProfilesService,
  ROLE_LABEL,
} from '../../../core/profiles/profiles.service';
import { type Team, type TeamMember, TeamService } from '../../../core/profiles/team.service';

const AVATAR_COLORS = [
  'bg-[#dcfbee] text-forest',
  'bg-[#e8eefc] text-[#2f4fa8]',
  'bg-[#fdf0dc] text-[#8a5a00]',
  'bg-[#f3e8fc] text-[#6b2fa8]',
  'bg-[#fde8e8] text-[#a8322a]',
];

@Component({
  selector: 'app-equipo',
  imports: [RouterLink],
  templateUrl: './equipo.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Equipo {
  private readonly teams = inject(TeamService);
  private readonly profiles = inject(ProfilesService);

  protected readonly roleLabel = ROLE_LABEL;
  protected readonly memberRoles: MemberRole[] = ['cashier', 'admin'];
  protected readonly money = money;
  protected readonly when = when;

  private readonly businessId = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id') ?? '')),
    { initialValue: '' },
  );

  protected readonly team = signal<Team | null>(null);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly busy = signal(false);
  protected readonly copied = signal(false);
  protected readonly inviting = signal(false);
  protected readonly editing = signal<string | null>(null);
  protected readonly confirmRemove = signal(false);

  protected readonly email = signal('');
  protected readonly role = signal<MemberRole>('cashier');
  protected readonly caja = signal('');
  protected readonly newCaja = signal('');
  protected readonly addingCaja = signal(false);

  protected readonly people = computed(() => {
    const team = this.team();
    return team ? team.members.length + team.invites.length : 0;
  });
  protected readonly cajas = computed(() => {
    const used = this.team()?.cajas ?? [];
    return used.length ? used : ['Caja 1'];
  });
  protected readonly inviteCaja = computed(() =>
    this.addingCaja() ? this.newCaja().trim() : this.caja() || this.cajas()[0],
  );
  protected readonly canInvite = computed(
    () => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.email().trim()) && !!this.inviteCaja(),
  );
  protected canEdit(member: TeamMember): boolean {
    const team = this.team();
    if (!team || member.role === 'owner' || member.you) return false;
    return team.role === 'owner' || member.role === 'cashier';
  }

  protected avatar(index: number): string {
    return AVATAR_COLORS[index % AVATAR_COLORS.length];
  }

  protected initials(name: string): string {
    const parts = name.trim().split(/\s+/);
    return (
      (parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')
    ).toUpperCase();
  }

  constructor() {
    void this.load();
  }

  protected async copyCode(): Promise<void> {
    const code = this.team()?.business.code;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      this.copied.set(false);
    }
  }

  protected onEmail(event: Event): void {
    this.email.set((event.target as HTMLInputElement).value);
    this.error.set('');
  }

  protected onNewCaja(event: Event): void {
    this.newCaja.set((event.target as HTMLInputElement).value.slice(0, 20));
  }

  protected pickCaja(caja: string): void {
    this.addingCaja.set(false);
    this.caja.set(caja);
  }

  protected startNewCaja(): void {
    const used = new Set(this.cajas());
    let n = 1;
    while (used.has(`Caja ${n}`)) n++;
    this.newCaja.set(`Caja ${n}`);
    this.addingCaja.set(true);
  }

  protected async invite(): Promise<void> {
    if (!this.canInvite()) return;
    await this.run(async (id) => {
      const email = this.email().trim().toLowerCase();
      const team = await this.teams.invite(id, {
        email,
        role: this.role(),
        caja: this.inviteCaja(),
      });
      this.email.set('');
      this.addingCaja.set(false);
      this.inviting.set(false);
      this.notice.set(
        `Listo. Avísale a ${email} que entre a Cobra con ese correo de Google: ahí verá la invitación.`,
      );
      return team;
    });
  }

  protected dropInvite(inviteId: string): Promise<void> {
    return this.run((id) => this.teams.dropInvite(id, inviteId));
  }

  protected acceptRequest(requestId: string): Promise<void> {
    return this.run((id) => this.teams.acceptRequest(id, requestId));
  }

  protected toggleEdit(userId: string): void {
    this.confirmRemove.set(false);
    this.editing.update((current) => (current === userId ? null : userId));
  }

  protected setRole(member: TeamMember, role: MemberRole): Promise<void> {
    return this.run((id) => this.teams.updateMember(id, member.userId, { role }));
  }

  protected setCaja(member: TeamMember, event: Event): Promise<void> {
    const caja = (event.target as HTMLSelectElement).value;
    return this.run((id) => this.teams.updateMember(id, member.userId, { caja }));
  }

  protected async remove(member: TeamMember): Promise<void> {
    if (!this.confirmRemove()) {
      this.confirmRemove.set(true);
      return;
    }
    await this.run((id) => this.teams.removeMember(id, member.userId));
    this.editing.set(null);
    this.confirmRemove.set(false);
  }

  private async load(): Promise<void> {
    try {
      this.team.set(await this.teams.get(this.businessId()));
    } catch (err) {
      this.error.set(messageFrom(err, 'No pudimos cargar tu ekipo.'));
    }
  }

  private async run(action: (businessId: string) => Promise<Team>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      this.team.set(await action(this.businessId()));
      void this.profiles.load(true).catch(() => undefined);
    } catch (err) {
      this.error.set(messageFrom(err, 'No pudimos guardar el cambio. Intenta de nuebo.'));
    } finally {
      this.busy.set(false);
    }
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
