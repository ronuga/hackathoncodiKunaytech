import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface AssistantReport {
  title: string;
  businessName: string;
  catalogName: string | null;
  rangeLabel: string;
  generatedAt: number;
  stats: Array<{ label: string; value: string }>;
  byMethod: Array<{ label: string; value: string; count: number }>;
  days: Array<{ label: string; cents: number }>;
  products: Array<{ name: string; quantity: number; total: string }>;
  customers: Array<{ name: string; visits: number; total: string }>;
  sales: Array<{ at: number; concept: string; method: string; amount: string; status: string }>;
}

export interface AssistantReply {
  text: string;
  ai?: boolean;
  business: { id: string; name: string } | null;
  cards?: Array<{
    title: string;
    subtitle?: string;
    value?: string;
    image?: string | null;
    actions?: string[];
  }>;
  table?: { columns: string[]; rows: string[][] };
  report?: AssistantReport;
  links?: Array<{ label: string; path: string }>;
  suggestions?: string[];
  tutorial?: AssistantTutorial;
  library?: Array<{
    category: string;
    items: Array<{ id: string; title: string; minutes: number }>;
  }>;
}

export interface AssistantTutorial {
  id: string;
  title: string;
  category: string;
  summary: string;
  steps: Array<{ title: string; detail: string; path?: string }>;
  tips: string[];
  link?: { label: string; path: string };
  minutes: number;
}

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: number;
  questions: number;
}

export interface SavedConversation {
  id: string;
  title: string;
  updatedAt: number;
  messages: Array<{ from: 'me' | 'cobra'; text: string; reply?: AssistantReply; at: number }>;
}

export interface AssistantHints {
  commands: Array<{ command: string; hint: string; needsBusiness: boolean }>;
  businesses: Array<{ id: string; name: string; logoUrl: string | null }>;
}

@Injectable({ providedIn: 'root' })
export class AssistantService {
  private readonly http = inject(HttpClient);

  hints(): Promise<AssistantHints> {
    return firstValueFrom(this.http.get<AssistantHints>('/api/assistant/hints'));
  }

  ask(
    message: string,
    businessId: string | null,
    conversationId: string | null = null,
  ): Promise<AssistantReply & { conversationId: string }> {
    return firstValueFrom(
      this.http.post<AssistantReply & { conversationId: string }>('/api/assistant', {
        message,
        ...(businessId ? { businessId } : {}),
        ...(conversationId ? { conversationId } : {}),
      }),
    );
  }

  speak(text: string): Promise<Blob> {
    return firstValueFrom(
      this.http.post('/api/assistant/voice', { text }, { responseType: 'blob' }),
    );
  }

  conversations(): Promise<{ conversations: ConversationSummary[] }> {
    return firstValueFrom(
      this.http.get<{ conversations: ConversationSummary[] }>('/api/assistant/conversations'),
    );
  }

  conversation(id: string): Promise<SavedConversation> {
    return firstValueFrom(
      this.http.get<SavedConversation>(`/api/assistant/conversations/${encodeURIComponent(id)}`),
    );
  }

  remove(id: string): Promise<void> {
    return firstValueFrom(
      this.http.delete<void>(`/api/assistant/conversations/${encodeURIComponent(id)}`),
    );
  }

  removeAll(): Promise<void> {
    return firstValueFrom(this.http.delete<void>('/api/assistant/conversations'));
  }
}

export function reportCsv(report: AssistantReport): string {
  const cell = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`;
  const lines: string[] = [
    cell(report.title),
    `${cell('Periodo')},${cell(report.rangeLabel)}`,
    '',
    ...report.stats.map((s) => `${cell(s.label)},${cell(s.value)}`),
    '',
    [cell('Fecha'), cell('Concepto'), cell('Forma'), cell('Estado'), cell('Monto')].join(','),
    ...report.sales.map((s) =>
      [
        cell(new Date(s.at).toLocaleString('es-MX')),
        cell(s.concept),
        cell(s.method),
        cell(s.status),
        cell(s.amount),
      ].join(','),
    ),
  ];
  if (report.products.length) {
    lines.push('', [cell('Producto'), cell('Piezas'), cell('Total')].join(','));
    lines.push(
      ...report.products.map((p) => [cell(p.name), cell(p.quantity), cell(p.total)].join(',')),
    );
  }
  return '﻿' + lines.join('\r\n');
}
