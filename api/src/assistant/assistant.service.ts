import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { SessionUser } from '../auth/session-user.js';
import { DatabaseService } from '../database/database.service.js';
import type { Business } from '../profiles/profile.js';
import { ProfilesService } from '../profiles/profiles.service.js';
import {
  TUTORIALS,
  type Tutorial,
  findTutorials,
  nearTutorials,
  tutorialById,
} from './tutorials.js';
import {
  COMMANDS,
  type Range,
  bestMatch,
  intentOf,
  normalize,
  rangeOf,
  startOfDay,
} from './assistant.js';

export interface ReplyCard {
  title: string;
  subtitle?: string;
  value?: string;
  image?: string | null;
  actions?: string[];
}

export interface Report {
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
  sales: Array<{
    at: number;
    concept: string;
    method: string;
    amount: string;
    status: string;
  }>;
}

export interface AssistantReply {
  text: string;
  business: { id: string; name: string } | null;
  cards?: ReplyCard[];
  table?: { columns: string[]; rows: string[][] };
  report?: Report;
  links?: Array<{ label: string; path: string }>;
  suggestions?: string[];
  tutorial?: Tutorial;
  library?: Array<{
    category: string;
    items: Array<{ id: string; title: string; minutes: number }>;
  }>;
}

interface ChargeRow {
  id: string;
  business_id: string | null;
  method: string;
  amount_cents: number;
  concept: string;
  status: string;
  paid_at: number | null;
  created_at: number;
  expires_at: number | null;
  customer_id: string | null;
  phone_last4: string | null;
}

const METHOD: Record<string, string> = {
  qr: 'QR',
  push: 'A su celular',
  link: 'Link de pago',
};
const STATUS: Record<string, string> = {
  paid: 'Pagado',
  pending: 'Pendiente',
  expired: 'Vencido',
  canceled: 'Cancelado',
};

const money = (cents: number) =>
  `$${(cents / 100).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;
const shortDay = (at: number) =>
  new Intl.DateTimeFormat('es-MX', {
    timeZone: 'America/Mexico_City',
    weekday: 'short',
    day: 'numeric',
  }).format(at);

@Injectable()
export class AssistantService {
  constructor(
    private readonly database: DatabaseService,
    private readonly profiles: ProfilesService,
  ) {}

  private get db() {
    return this.database.db;
  }

  chat(
    user: SessionUser,
    input: {
      message?: unknown;
      businessId?: unknown;
      conversationId?: unknown;
    },
    now = Date.now(),
  ): AssistantReply & { conversationId: string } {
    const reply = this.ask(user, input, now);
    const message = String(input.message).trim().slice(0, 500);
    let id =
      typeof input.conversationId === 'string' &&
      this.ownConversation(user, input.conversationId)
        ? input.conversationId
        : null;
    if (!id) {
      id = randomBytes(12).toString('base64url');
      this.db
        .prepare(
          'INSERT INTO assistant_conversations (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run(id, user.id, titleOf(message), now, now);
      this.db
        .prepare(
          `DELETE FROM assistant_conversations WHERE user_id = ? AND id NOT IN
             (SELECT id FROM assistant_conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100)`,
        )
        .run(user.id, user.id);
    } else {
      this.db
        .prepare(
          'UPDATE assistant_conversations SET updated_at = ? WHERE id = ?',
        )
        .run(now, id);
    }
    const insert = this.db.prepare(
      'INSERT INTO assistant_messages (conversation_id, role, text, reply, created_at) VALUES (?, ?, ?, ?, ?)',
    );
    insert.run(id, 'me', message, null, now);
    insert.run(id, 'cobra', reply.text, JSON.stringify(reply), now);
    return { ...reply, conversationId: id };
  }

  conversations(user: SessionUser) {
    return {
      conversations: this.db
        .prepare(
          `SELECT c.id, c.title, c.updated_at AS updatedAt,
             (SELECT COUNT(*) FROM assistant_messages m WHERE m.conversation_id = c.id AND m.role = 'me') AS questions
           FROM assistant_conversations c WHERE c.user_id = ? ORDER BY c.updated_at DESC`,
        )
        .all(user.id) as Array<{
        id: string;
        title: string;
        updatedAt: number;
        questions: number;
      }>,
    };
  }

  conversation(user: SessionUser, id: string) {
    const row = this.ownConversation(user, id);
    if (!row) throw new NotFoundException('No encontramos esa conbersasion.');
    const messages = (
      this.db
        .prepare(
          'SELECT role, text, reply, created_at FROM assistant_messages WHERE conversation_id = ? ORDER BY id',
        )
        .all(id) as Array<{
        role: 'me' | 'cobra';
        text: string;
        reply: string | null;
        created_at: number;
      }>
    ).map((m) => ({
      from: m.role,
      text: m.text,
      reply: m.reply ? (JSON.parse(m.reply) as AssistantReply) : undefined,
      at: m.created_at,
    }));
    return {
      id: row.id,
      title: row.title,
      updatedAt: row.updated_at,
      messages,
    };
  }

  remove(user: SessionUser, id: string): void {
    if (!this.ownConversation(user, id))
      throw new NotFoundException('No encontramos esa conbersasion.');
    this.db
      .prepare('DELETE FROM assistant_messages WHERE conversation_id = ?')
      .run(id);
    this.db.prepare('DELETE FROM assistant_conversations WHERE id = ?').run(id);
  }

  removeAll(user: SessionUser): void {
    this.db
      .prepare(
        'DELETE FROM assistant_messages WHERE conversation_id IN (SELECT id FROM assistant_conversations WHERE user_id = ?)',
      )
      .run(user.id);
    this.db
      .prepare('DELETE FROM assistant_conversations WHERE user_id = ?')
      .run(user.id);
  }

  private ownConversation(user: SessionUser, id: string) {
    return this.db
      .prepare(
        'SELECT id, title, updated_at FROM assistant_conversations WHERE id = ? AND user_id = ?',
      )
      .get(id, user.id) as
      { id: string; title: string; updated_at: number } | undefined;
  }

  hints(user: SessionUser) {
    return {
      commands: COMMANDS.map(({ command, hint, needsBusiness }) => ({
        command,
        hint,
        needsBusiness,
      })),
      businesses: this.businesses(user).map((b) => ({
        id: b.id,
        name: b.name,
        logoUrl: b.logoUrl,
      })),
    };
  }

  ask(
    user: SessionUser,
    input: { message?: unknown; businessId?: unknown },
    now = Date.now(),
  ): AssistantReply {
    const message =
      typeof input.message === 'string'
        ? input.message.trim().slice(0, 500)
        : '';
    if (!message) throw new BadRequestException('Escrive tu pregunta.');
    const businesses = this.businesses(user);
    const intent = intentOf(message);

    const catalogs = businesses.length
      ? (this.db
          .prepare(
            `SELECT id, name, business_id, published FROM catalogs WHERE business_id IN (${businesses
              .map(() => '?')
              .join(',')})`,
          )
          .all(...businesses.map((b) => b.id)) as Array<{
          id: string;
          name: string;
          business_id: string;
          published: number;
        }>)
      : [];
    const catalog = normalize(message).includes('catalogo')
      ? bestMatch(message, catalogs)
      : null;
    const remembered =
      businesses.find((b) => b.id === input.businessId) ?? null;
    const named =
      bestMatch(message, businesses) ??
      (catalog
        ? (businesses.find((b) => b.id === catalog.business_id) ?? null)
        : null);
    const business =
      named ?? remembered ?? (businesses.length === 1 ? businesses[0] : null);

    if (
      !businesses.length &&
      !['ayuda', 'guia', 'saludo', 'desconocido'].includes(intent)
    ) {
      return {
        text: 'Todavía no tienes un negocio en Cobra. Ábrelo en Perfiles y aquí te digo cómo va.',
        business: null,
        links: [{ label: 'Abrir un negocio', path: '/perfiles' }],
      };
    }

    switch (intent) {
      case 'comercios':
        return this.comercios(user, businesses, now);
      case 'ventas':
        return this.ventas(
          user,
          message,
          business,
          named !== null,
          businesses,
          now,
        );
      case 'clientes':
        return this.clientes(
          user,
          message,
          business,
          named !== null,
          businesses,
          now,
        );
      case 'pendientes':
        return this.pendientes(user, business, named !== null, businesses, now);
      case 'catalogos':
        return this.catalogos(business, businesses, catalogs);
      case 'promociones':
        return this.promociones(business, businesses, now);
      case 'reporte':
        if (!business)
          return {
            text: '¿De qué negocio quieres el reporte?',
            business: null,
            suggestions: businesses.map((b) => `Reporte de ${b.name}`),
          };
        return this.reporte(user, message, business, catalog, now);
      case 'guia':
        return this.guia(message, remembered);
      case 'tutoriales':
        return this.biblioteca(remembered);
      case 'saludo':
        return {
          text: `¡Hola, ${user.name.split(' ')[0] || 'qué tal'}! Pregúntame por tus ventas, clientes o pendientes, o escribe «/» para ver lo que sé hacer.`,
          business: remembered,
          suggestions: this.starters(business ?? businesses[0] ?? null),
        };
      case 'ayuda':
        return this.ayuda(business ?? businesses[0] ?? null, remembered);
      default:
        return {
          text: 'No te entendí del todo. Puedo decirte tus ventas, clientes, pendientes, catálogos y promociones, armar un reporte o enseñarte a usar Cobra paso a paso.',
          business: remembered,
          suggestions: [
            ...this.starters(business ?? businesses[0] ?? null),
            '/tutoriales',
          ],
        };
    }
  }

  private comercios(
    user: SessionUser,
    businesses: Business[],
    now: number,
  ): AssistantReply {
    const today = startOfDay(now);
    const cards = businesses.map((b) => {
      const paid = this.charges(user, [b], {
        from: today,
        to: now,
        label: 'hoy',
      }).filter((c) => c.status === 'paid');
      const total = paid.reduce((s, c) => s + c.amount_cents, 0);
      return {
        title: b.name,
        subtitle: `${roleLabel(b.role)} · ${plural(paid.length, 'cobro', 'cobros')} hoy`,
        value: money(total),
        image: b.logoUrl,
        actions: [
          `Ventas de ${b.name} esta semana`,
          `Clientes de ${b.name}`,
          `Reporte de ${b.name}`,
        ],
      };
    });
    return {
      text: `Tienes ${plural(businesses.length, 'negocio', 'negocios')}. Esto llevan hoy:`,
      business: null,
      cards,
    };
  }

  private ventas(
    user: SessionUser,
    message: string,
    business: Business | null,
    named: boolean,
    all: Business[],
    now: number,
  ): AssistantReply {
    const range = rangeOf(message, now, 'hoy');
    const scope = business ? [business] : all;
    void named;
    const paid = this.charges(user, scope, range).filter(
      (c) => c.status === 'paid',
    );
    const total = paid.reduce((s, c) => s + c.amount_cents, 0);
    const where = scope.length === 1 ? scope[0].name : 'tus negocios';
    if (!paid.length)
      return {
        text: `${capital(range.label)} ${where} no tiene cobros pagados todavía.`,
        business: scope.length === 1 ? pick(scope[0]) : null,
        suggestions: [
          `Ventas de ${where} este mes`,
          ...(scope.length === 1 ? [`Pendientes de ${where}`] : []),
        ],
      };
    const byMethod = groupMethod(paid);
    const reply: AssistantReply = {
      text: `${capital(range.label)} ${where} vendió ${money(total)} en ${plural(paid.length, 'cobro pagado', 'cobros pagados')} (ticket promedio ${money(Math.round(total / paid.length))}).`,
      business: scope.length === 1 ? pick(scope[0]) : null,
      table: {
        columns: ['Forma de cobro', 'Cobros', 'Total'],
        rows: byMethod.map((m) => [m.label, String(m.count), m.value]),
      },
      suggestions:
        scope.length === 1
          ? [`Reporte de ${scope[0].name}`, `Clientes de ${scope[0].name}`]
          : [],
    };
    if (scope.length > 1) {
      reply.table = {
        columns: ['Negocio', 'Cobros', 'Total'],
        rows: scope.map((b) => {
          const mine = paid.filter((c) => c.business_id === b.id);
          return [
            b.name,
            String(mine.length),
            money(mine.reduce((s, c) => s + c.amount_cents, 0)),
          ];
        }),
      };
    }
    return reply;
  }

  private clientes(
    user: SessionUser,
    message: string,
    business: Business | null,
    named: boolean,
    all: Business[],
    now: number,
  ): AssistantReply {
    const range = rangeOf(message, now, 'todo');
    const scope = business ? [business] : all;
    const paid = this.charges(user, scope, range).filter(
      (c) => c.status === 'paid' && c.customer_id,
    );
    const where = scope.length === 1 ? scope[0].name : 'tus negocios';
    const people = new Map<string, { visits: number; cents: number }>();
    for (const c of paid) {
      const p = people.get(c.customer_id!) ?? { visits: 0, cents: 0 };
      p.visits++;
      p.cents += c.amount_cents;
      people.set(c.customer_id!, p);
    }
    const when = range.from === null ? '' : ` ${range.label}`;
    if (!people.size)
      return {
        text: `Nadie le ha comprado con CoDi a ${where}${when} todavía.`,
        business: scope.length === 1 ? pick(scope[0]) : null,
      };
    const returning = [...people.values()].filter((p) => p.visits > 1).length;
    const top = [...people.entries()]
      .sort((a, b) => b[1].cents - a[1].cents)
      .slice(0, 5);
    const names = this.namesOf(top.map(([id]) => id));
    return {
      text: `${capital(`${plural(people.size, 'cliente', 'clientes')}`)} le ${people.size === 1 ? 'compró' : 'compraron'} a ${where}${when}; ${returning} ${returning === 1 ? 'ha regresado' : 'han regresado'} más de una vez.`,
      business: scope.length === 1 ? pick(scope[0]) : null,
      table: {
        columns: ['Cliente', 'Visitas', 'Gastó'],
        rows: top.map(([id, p]) => [
          names.get(id) ?? id,
          String(p.visits),
          money(p.cents),
        ]),
      },
      links: [
        {
          label: 'Ver todos los clientes',
          path:
            scope.length === 1
              ? `/negocios/${scope[0].id}/clientes`
              : '/contactos',
        },
      ],
      suggestions:
        named || scope.length === 1 ? [`Clientes de ${where} este mes`] : [],
    };
  }

  private pendientes(
    user: SessionUser,
    business: Business | null,
    _named: boolean,
    all: Business[],
    now: number,
  ): AssistantReply {
    const scope = business ? [business] : all;
    const pending = this.charges(user, scope, {
      from: null,
      to: now,
      label: '',
    }).filter(
      (c) =>
        c.status === 'pending' && (c.expires_at === null || c.expires_at > now),
    );
    const where = scope.length === 1 ? scope[0].name : 'tus negocios';
    if (!pending.length)
      return {
        text: `${capital(where)} no tiene cobros pendientes. ¡Todo pagado!`,
        business: scope.length === 1 ? pick(scope[0]) : null,
      };
    const total = pending.reduce((s, c) => s + c.amount_cents, 0);
    return {
      text: `${capital(where)} tiene ${plural(pending.length, 'cobro pendiente', 'cobros pendientes')} por ${money(total)}.`,
      business: scope.length === 1 ? pick(scope[0]) : null,
      table: {
        columns: ['Cobro', 'Forma', 'Monto'],
        rows: pending
          .slice(0, 10)
          .map((c) => [
            c.phone_last4 ? `${c.concept} · ••${c.phone_last4}` : c.concept,
            METHOD[c.method] ?? c.method,
            money(c.amount_cents),
          ]),
      },
      links: [{ label: 'Ver en Movimientos', path: '/movimientos' }],
    };
  }

  private catalogos(
    business: Business | null,
    all: Business[],
    catalogs: Array<{
      id: string;
      name: string;
      business_id: string;
      published: number;
    }>,
  ): AssistantReply {
    const scope = business ? [business] : all;
    const list = catalogs.filter((c) =>
      scope.some((b) => b.id === c.business_id),
    );
    const where = scope.length === 1 ? scope[0].name : 'tus negocios';
    if (!list.length)
      return {
        text: `${capital(where)} todavía no tiene catálogos.`,
        business: scope.length === 1 ? pick(scope[0]) : null,
        links: [{ label: 'Crear un catálogo', path: '/catalogo' }],
      };
    const orders = this.db.prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(o.total_cents), 0) AS cents FROM orders o
       JOIN charges c ON c.id = o.charge_id WHERE o.catalog_id = ? AND c.status = 'paid'`,
    );
    return {
      text: `${capital(where)} tiene ${plural(list.length, 'catálogo', 'catálogos')}:`,
      business: scope.length === 1 ? pick(scope[0]) : null,
      cards: list.map((c) => {
        const o = orders.get(c.id) as { n: number; cents: number };
        const owner = all.find((b) => b.id === c.business_id);
        return {
          title: c.name,
          subtitle: `${c.published ? 'Publicado' : 'Borrador'}${scope.length > 1 && owner ? ` · ${owner.name}` : ''} · ${plural(o.n, 'pedido pagado', 'pedidos pagados')}`,
          value: money(o.cents),
          actions: [`Reporte del catálogo ${c.name}`],
        };
      }),
      links: [{ label: 'Ir a Catálogo', path: '/catalogo' }],
    };
  }

  private promociones(
    business: Business | null,
    all: Business[],
    now: number,
  ): AssistantReply {
    const scope = business ? [business] : all;
    const rows = this.db
      .prepare(
        `SELECT p.id, p.business_id, p.data, p.active,
           (SELECT COUNT(*) FROM promotion_uses u JOIN charges c ON c.id = u.charge_id
             WHERE u.promotion_id = p.id AND c.status = 'paid') AS uses
         FROM promotions p WHERE p.archived = 0 AND p.business_id IN (${scope.map(() => '?').join(',')})`,
      )
      .all(...scope.map((b) => b.id)) as Array<{
      id: string;
      business_id: string;
      data: string;
      active: number;
      uses: number;
    }>;
    const where = scope.length === 1 ? scope[0].name : 'tus negocios';
    void now;
    if (!rows.length)
      return {
        text: `${capital(where)} no tiene promociones todavía.`,
        business: scope.length === 1 ? pick(scope[0]) : null,
        links: [
          {
            label: 'Crear una promoción',
            path:
              scope.length === 1
                ? `/negocios/${scope[0].id}/promociones`
                : '/promociones',
          },
        ],
      };
    const active = rows.filter((r) => r.active === 1).length;
    return {
      text: `${capital(where)} tiene ${plural(rows.length, 'promoción', 'promociones')} (${active} ${active === 1 ? 'activa' : 'activas'}).`,
      business: scope.length === 1 ? pick(scope[0]) : null,
      table: {
        columns: ['Promoción', 'Estado', 'Usos pagados'],
        rows: rows.map((r) => [
          (JSON.parse(r.data) as { name: string }).name,
          r.active ? 'Activa' : 'En pausa',
          String(r.uses),
        ]),
      },
      links: [
        {
          label: 'Ir a Promociones',
          path:
            scope.length === 1
              ? `/negocios/${scope[0].id}/promociones`
              : '/promociones',
        },
      ],
    };
  }

  private reporte(
    user: SessionUser,
    message: string,
    business: Business,
    catalog: { id: string; name: string; business_id: string } | null,
    now: number,
  ): AssistantReply {
    const range = rangeOf(message, now, '30');
    let charges = this.charges(user, [business], range);
    const orderRows = this.db
      .prepare(
        `SELECT o.charge_id, o.items, o.catalog_id FROM orders o WHERE o.business_id = ?${catalog ? ' AND o.catalog_id = ?' : ''}`,
      )
      .all(...(catalog ? [business.id, catalog.id] : [business.id])) as Array<{
      charge_id: string;
      items: string;
      catalog_id: string;
    }>;
    if (catalog) {
      const ids = new Set(orderRows.map((o) => o.charge_id));
      charges = charges.filter((c) => ids.has(c.id));
    }
    const paid = charges.filter((c) => c.status === 'paid');
    const total = paid.reduce((s, c) => s + c.amount_cents, 0);
    const pending = charges.filter(
      (c) =>
        c.status === 'pending' && (c.expires_at === null || c.expires_at > now),
    );
    const lost = charges.filter(
      (c) => c.status === 'expired' || c.status === 'canceled',
    );
    const customers = new Set(paid.map((c) => c.customer_id).filter(Boolean));

    const start =
      range.from ??
      (paid.length
        ? startOfDay(Math.min(...paid.map((c) => c.paid_at ?? c.created_at)))
        : startOfDay(now));
    const dayCount = Math.min(
      31,
      Math.max(1, Math.ceil((now - start) / 86_400_000)),
    );
    const days = Array.from({ length: dayCount }, (_, i) => {
      const from = startOfDay(now) - (dayCount - 1 - i) * 86_400_000;
      const cents = paid
        .filter((c) => {
          const at = c.paid_at ?? c.created_at;
          return at >= from && at < from + 86_400_000;
        })
        .reduce((s, c) => s + c.amount_cents, 0);
      return { label: shortDay(from + 12 * 3_600_000), cents };
    });

    const paidIds = new Set(paid.map((c) => c.id));
    const products = new Map<string, { quantity: number; cents: number }>();
    for (const o of orderRows.filter((o) => paidIds.has(o.charge_id))) {
      for (const item of JSON.parse(o.items) as Array<{
        name: string;
        option?: string;
        quantity: number;
        unitCents: number;
      }>) {
        const key = [item.name, item.option].filter(Boolean).join(' · ');
        const p = products.get(key) ?? { quantity: 0, cents: 0 };
        p.quantity += item.quantity;
        p.cents += item.unitCents * item.quantity;
        products.set(key, p);
      }
    }

    const spend = new Map<string, { visits: number; cents: number }>();
    for (const c of paid.filter((c) => c.customer_id)) {
      const p = spend.get(c.customer_id!) ?? { visits: 0, cents: 0 };
      p.visits++;
      p.cents += c.amount_cents;
      spend.set(c.customer_id!, p);
    }
    const topCustomers = [...spend.entries()]
      .sort((a, b) => b[1].cents - a[1].cents)
      .slice(0, 5);
    const names = this.namesOf(topCustomers.map(([id]) => id));

    const report: Report = {
      title: catalog
        ? `Reporte del catálogo ${catalog.name}`
        : `Reporte de ventas de ${business.name}`,
      businessName: business.name,
      catalogName: catalog?.name ?? null,
      rangeLabel: range.label,
      generatedAt: now,
      stats: [
        { label: 'Vendido', value: money(total) },
        { label: 'Cobros pagados', value: String(paid.length) },
        {
          label: 'Ticket promedio',
          value: money(paid.length ? Math.round(total / paid.length) : 0),
        },
        { label: 'Clientes', value: String(customers.size) },
        {
          label: 'Pendientes',
          value: `${pending.length} · ${money(pending.reduce((s, c) => s + c.amount_cents, 0))}`,
        },
        { label: 'Vencidos o cancelados', value: String(lost.length) },
      ],
      byMethod: groupMethod(paid),
      days,
      products: [...products.entries()]
        .sort((a, b) => b[1].cents - a[1].cents)
        .slice(0, 8)
        .map(([name, p]) => ({
          name,
          quantity: p.quantity,
          total: money(p.cents),
        })),
      customers: topCustomers.map(([id, p]) => ({
        name: names.get(id) ?? id,
        visits: p.visits,
        total: money(p.cents),
      })),
      sales: [...charges]
        .sort(
          (a, b) => (b.paid_at ?? b.created_at) - (a.paid_at ?? a.created_at),
        )
        .slice(0, 15)
        .map((c) => ({
          at: c.paid_at ?? c.created_at,
          concept: c.concept,
          method: METHOD[c.method] ?? c.method,
          amount: money(c.amount_cents),
          status: STATUS[c.status] ?? c.status,
        })),
    };
    return {
      text: paid.length
        ? `Listo, aquí está el ${report.title.charAt(0).toLowerCase()}${report.title.slice(1)} de ${range.label}. Vendió ${money(total)} en ${plural(paid.length, 'cobro', 'cobros')}.`
        : `En ${range.label} ${catalog ? `el catálogo ${catalog.name}` : business.name} no tiene ventas pagadas; igual te dejo el reporte.`,
      business: pick(business),
      report,
      suggestions: [
        `Reporte de ${business.name} este mes`,
        `Reporte de ${business.name} hoy`,
      ],
    };
  }

  private guia(message: string, remembered: Business | null): AssistantReply {
    const asked = message
      .match(/^\s*c[oó]mo:\s*(.+)$/i)?.[1]
      ?.trim()
      .toLowerCase();
    const exact = asked
      ? TUTORIALS.find((t) => t.title.toLowerCase() === asked)
      : null;
    const found = exact ? [exact] : findTutorials(message);
    const tutorial = found[0];
    if (!tutorial) {
      const near = nearTutorials(message);
      return {
        text: near.length
          ? 'No tengo una guía exacta para eso, pero quizá te sirve alguna de estas:'
          : 'Todavía no tengo una guía para eso. Estas son todas las que tengo:',
        business: remembered,
        ...(near.length
          ? {
              suggestions: [
                ...near.map((t) => `Cómo: ${t.title}`),
                '/tutoriales',
              ],
            }
          : { library: this.biblioteca(remembered).library }),
      };
    }
    const related = [
      ...tutorial.related
        .map((id) => tutorialById(id))
        .filter((t): t is Tutorial => !!t),
      ...found.slice(1),
    ].filter(
      (t, i, all) =>
        t.id !== tutorial.id && all.findIndex((x) => x.id === t.id) === i,
    );
    return {
      text: tutorial.summary,
      business: remembered,
      tutorial,
      suggestions: related.slice(0, 4).map((t) => `Cómo: ${t.title}`),
    };
  }

  private biblioteca(remembered: Business | null): AssistantReply {
    const categories = [...new Set(TUTORIALS.map((t) => t.category))];
    return {
      text: `Tengo ${TUTORIALS.length} guías paso a paso. Toca una o pregúntame «¿cómo…?» con tus palabras.`,
      business: remembered,
      library: categories.map((category) => ({
        category,
        items: TUTORIALS.filter((t) => t.category === category).map((t) => ({
          id: t.id,
          title: t.title,
          minutes: t.minutes,
        })),
      })),
    };
  }

  private ayuda(
    business: Business | null,
    remembered: Business | null,
  ): AssistantReply {
    return {
      text: 'Soy tu guía en Cobra. Puedes escribir normal o usar comandos:',
      business: remembered,
      table: {
        columns: ['Escribe', 'Para'],
        rows: COMMANDS.map((c) => [
          c.command + (c.needsBusiness ? ' negocio' : ''),
          c.hint,
        ]),
      },
      suggestions: [
        ...this.starters(business),
        '/tutoriales',
        '¿Cómo cobro con CoDi?',
      ],
    };
  }

  private starters(business: Business | null): string[] {
    const name = business?.name ?? 'mi negocio';
    return [
      `¿Cuánto vendí hoy en ${name}?`,
      `¿Cuántos clientes compraron en ${name}?`,
      `Genera un reporte de ${name}`,
      '/comercios',
    ];
  }

  private businesses(user: SessionUser): Business[] {
    return this.profiles.list(user.id).businesses;
  }

  private charges(
    user: SessionUser,
    scope: Business[],
    range: Range,
  ): ChargeRow[] {
    const rows: ChargeRow[] = [];
    for (const b of scope) {
      const own = b.role === 'cashier';
      rows.push(
        ...(this.db
          .prepare(
            `SELECT id, business_id, method, amount_cents, concept, status, paid_at, created_at, expires_at,
                    customer_id, phone_last4
             FROM charges
             WHERE business_id = ? ${own ? 'AND created_by = ?' : ''}
               AND COALESCE(paid_at, created_at) >= ? AND COALESCE(paid_at, created_at) <= ?`,
          )
          .all(
            b.id,
            ...(own ? [user.id] : []),
            range.from ?? 0,
            range.to,
          ) as unknown as ChargeRow[]),
      );
    }
    return rows;
  }

  private namesOf(ids: string[]): Map<string, string> {
    const names = new Map<string, string>();
    const find = this.db.prepare(
      `SELECT o.customer_name FROM orders o JOIN charges c ON c.id = o.charge_id
       WHERE c.customer_id = ? ORDER BY o.created_at DESC LIMIT 1`,
    );
    for (const id of ids) {
      const row = find.get(id) as { customer_name: string } | undefined;
      if (row?.customer_name?.trim())
        names.set(id, `${row.customer_name.trim()} (${id})`);
    }
    return names;
  }
}

function groupMethod(paid: ChargeRow[]) {
  return ['qr', 'push', 'link']
    .map((m) => {
      const list = paid.filter((c) => c.method === m);
      return {
        label: METHOD[m],
        count: list.length,
        value: money(list.reduce((s, c) => s + c.amount_cents, 0)),
      };
    })
    .filter((m) => m.count > 0);
}

function titleOf(message: string): string {
  const clean = message.replace(/\s+/g, ' ').trim();
  return clean.length > 60 ? `${clean.slice(0, 57)}…` : clean;
}

const pick = (b: Business) => ({ id: b.id, name: b.name });
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const roleLabel = (role: string) =>
  role === 'owner' ? 'Dueño' : role === 'admin' ? 'Administrador' : 'Cajero';
