import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TutorialCard } from '../../../shared/tutorial-card/tutorial-card';
import { AuthService } from '../../../core/auth/auth.service';
import { DialogService } from '../../../shared/dialog/dialog.service';
import {
  type AssistantHints,
  type AssistantReport,
  type AssistantReply,
  AssistantService,
  type ConversationSummary,
  reportCsv,
} from '../../../core/assistant/assistant';

interface Message {
  id: number;
  from: 'me' | 'cobra';
  text: string;
  reply?: AssistantReply;
}

const BUSINESS_COMMAND = /^\/(comercio|negocio)s?\b/i;

@Component({
  selector: 'app-asistente',
  imports: [RouterLink, TutorialCard],
  templateUrl: './asistente.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: block;
    }
    .chat {
      display: flex;
      flex-direction: column;
      width: 100%;
      max-width: 860px;
      margin: 0 auto;
      min-height: calc(100dvh - 120px);
    }
    .history-backdrop {
      position: fixed;
      inset: 0;
      z-index: 60;
      background: rgb(11 13 12 / 0.35);
      backdrop-filter: blur(2px);
    }
    .history-panel {
      position: fixed;
      top: 0;
      right: 0;
      bottom: 0;
      z-index: 61;
      width: min(380px, 92vw);
      display: flex;
      flex-direction: column;
      background: #fff;
      box-shadow: -12px 0 40px rgb(11 13 12 / 0.12);
    }
    .composer {
      position: sticky;
      bottom: 12px;
    }
    @media (max-width: 1023.98px) {
      .composer {
        bottom: 84px;
      }
    }
    @media print {
      .no-print {
        display: none !important;
      }
    }
  `,
})
export class Asistente {
  private readonly api = inject(AssistantService);
  private readonly user = inject(AuthService).user;
  private readonly dialog = inject(DialogService);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('end');
  private readonly field = viewChild<ElementRef<HTMLTextAreaElement>>('field');

  protected readonly messages = signal<Message[]>([]);
  protected readonly draft = signal('');
  protected readonly thinking = signal(false);
  protected readonly hints = signal<AssistantHints | null>(null);
  protected readonly context = signal<{ id: string; name: string } | null>(null);
  protected readonly firstName = computed(() => this.user()?.name?.split(' ')[0] ?? '');
  protected readonly Math = Math;
  protected readonly conversationId = signal<string | null>(null);
  protected readonly history = signal<ConversationSummary[]>([]);
  protected readonly historyOpen = signal(false);
  protected readonly opening = signal<string | null>(null);
  private next = 0;

  protected readonly menu = computed(() => {
    const text = this.draft();
    const hints = this.hints();
    if (!hints || !text.startsWith('/')) return null;
    const command = text.match(/^\/\S*/)?.[0] ?? '/';
    const rest = text.slice(command.length).trim().toLowerCase();
    if (BUSINESS_COMMAND.test(text)) {
      return {
        kind: 'businesses' as const,
        items: hints.businesses.filter((b) => !rest || b.name.toLowerCase().includes(rest)),
      };
    }
    const needs = hints.commands.find((c) => c.command === command && c.needsBusiness);
    if (needs && text.length > command.length) {
      return {
        kind: 'pick' as const,
        command,
        items: hints.businesses.filter((b) => !rest || b.name.toLowerCase().includes(rest)),
      };
    }
    return {
      kind: 'commands' as const,
      items: hints.commands.filter((c) => c.command.startsWith(command.toLowerCase())),
    };
  });

  protected readonly starters = computed(() => {
    const name = this.context()?.name ?? this.hints()?.businesses[0]?.name ?? 'mi negocio';
    return [
      `¿Cuánto vendí hoy en ${name}?`,
      `¿Cuántos clientes compraron en ${name}?`,
      `Genera un reporte de ${name}`,
      '/comercios',
      '¿Quién me debe?',
      '¿Cómo creo una promoción?',
      '/tutoriales',
    ];
  });

  constructor() {
    void this.api
      .hints()
      .then((h) => this.hints.set(h))
      .catch(() => undefined);
    void this.loadHistory();
  }

  private async loadHistory(): Promise<void> {
    try {
      this.history.set((await this.api.conversations()).conversations);
    } catch {}
  }

  protected startNew(closeHistory = true): void {
    this.conversationId.set(null);
    this.messages.set([]);
    this.context.set(null);
    if (closeHistory) this.historyOpen.set(false);
    this.field()?.nativeElement.focus();
  }

  protected async open(id: string): Promise<void> {
    if (this.opening()) return;
    this.opening.set(id);
    try {
      const saved = await this.api.conversation(id);
      this.next = 0;
      this.messages.set(
        saved.messages.map((m) => ({
          id: ++this.next,
          from: m.from,
          text: m.text,
          reply: m.reply,
        })),
      );
      const last = [...saved.messages].reverse().find((m) => m.reply?.business);
      this.context.set(last?.reply?.business ?? null);
      this.conversationId.set(saved.id);
      this.historyOpen.set(false);
      setTimeout(() =>
        this.scroller()?.nativeElement.scrollIntoView?.({ behavior: 'auto', block: 'end' }),
      );
    } catch {
      void this.loadHistory();
    } finally {
      this.opening.set(null);
    }
  }

  protected async remove(c: ConversationSummary): Promise<void> {
    const ok = await this.dialog.confirm({
      title: '¿Borrar esta conversación?',
      message: `«${c.title}» se borra para siempre.`,
      confirmText: 'Borrar',
      danger: true,
    });
    if (!ok) return;
    try {
      await this.api.remove(c.id);
      this.history.update((list) => list.filter((x) => x.id !== c.id));
      if (this.conversationId() === c.id) this.startNew(false);
    } catch {
      void this.loadHistory();
    }
  }

  protected async removeAll(): Promise<void> {
    const ok = await this.dialog.confirm({
      title: '¿Borrar todo el historial?',
      message: `Se borran tus ${this.history().length} conversaciones para siempre.`,
      confirmText: 'Borrar todo',
      danger: true,
    });
    if (!ok) return;
    try {
      await this.api.removeAll();
      this.history.set([]);
      this.startNew(false);
    } catch {
      void this.loadHistory();
    }
  }

  protected when(at: number): string {
    const day = 86_400_000;
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    if (at >= start.getTime())
      return new Intl.DateTimeFormat('es-MX', { hour: 'numeric', minute: '2-digit' }).format(at);
    if (at >= start.getTime() - day) return 'Ayer';
    return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short' }).format(at);
  }

  protected async send(text = this.draft()): Promise<void> {
    const message = text.trim();
    if (!message || this.thinking()) return;
    this.draft.set('');
    this.push({ from: 'me', text: message });
    this.thinking.set(true);
    try {
      const reply = await this.api.ask(message, this.context()?.id ?? null, this.conversationId());
      if (reply.business) this.context.set(reply.business);
      if (reply.conversationId !== this.conversationId())
        this.conversationId.set(reply.conversationId);
      void this.loadHistory();
      this.push({ from: 'cobra', text: reply.text, reply });
    } catch (err) {
      const msg =
        err instanceof HttpErrorResponse
          ? (err.error as { message?: unknown } | null)?.message
          : null;
      this.push({
        from: 'cobra',
        text: typeof msg === 'string' && msg ? msg : 'No pude responder ahorita. Intenta de nuebo.',
      });
    } finally {
      this.thinking.set(false);
      this.field()?.nativeElement.focus();
    }
  }

  protected useCommand(command: string, needsBusiness: boolean): void {
    if (needsBusiness) {
      this.draft.set(`${command} `);
      this.field()?.nativeElement.focus();
    } else void this.send(command);
  }

  protected useBusiness(business: { id: string; name: string }, command?: string): void {
    if (command) {
      void this.send(`${command} ${business.name}`);
      return;
    }
    this.context.set({ id: business.id, name: business.name });
    this.draft.set('');
    void this.send(`¿Cuánto vendí hoy en ${business.name}?`);
  }

  protected onKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      const menu = this.menu();
      if (menu && menu.items.length && !this.draft().includes(' ')) {
        const first = menu.items[0];
        if (menu.kind === 'commands' && 'command' in first)
          return this.useCommand(first.command, first.needsBusiness);
        if (menu.kind === 'businesses' && 'id' in first) return this.useBusiness(first);
      }
      void this.send();
    }
  }

  protected clearContext(): void {
    this.context.set(null);
  }

  protected download(report: AssistantReport): void {
    const blob = new Blob([reportCsv(report)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${report.title.toLowerCase().replace(/[^a-z0-9áéíóúñ]+/gi, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  protected linkPath(path: string): string {
    return path.split('?')[0];
  }

  protected linkQuery(path: string): Record<string, string> | null {
    const query = path.split('?')[1];
    return query ? Object.fromEntries(new URLSearchParams(query)) : null;
  }

  protected print(): void {
    window.print();
  }

  protected maxDay(report: AssistantReport): number {
    return Math.max(1, ...report.days.map((d) => d.cents));
  }

  protected time(at: number): string {
    return new Intl.DateTimeFormat('es-MX', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    }).format(at);
  }

  private push(message: Omit<Message, 'id'>): void {
    this.messages.update((list) => [...list, { ...message, id: ++this.next }]);
    setTimeout(() =>
      this.scroller()?.nativeElement.scrollIntoView?.({ behavior: 'smooth', block: 'end' }),
    );
  }
}
