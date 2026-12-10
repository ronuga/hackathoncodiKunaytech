import { BadRequestException } from '@nestjs/common';

export type PromotionKind = 'percent' | 'amount' | 'nxm' | 'price' | 'shipping';
export type PromotionAccess = 'auto' | 'code' | 'reward';
export type PromotionScope = 'all' | 'categories' | 'products';

export interface PromotionSchedule {
  days: number[];
  from: string | null;
  to: string | null;
}

export interface PromotionDesign {
  name: string;
  kind: PromotionKind;
  percent: number;
  amountCents: number;
  buy: number;
  pay: number;
  scope: PromotionScope;
  targets: string[];
  minCents: number;
  access: PromotionAccess;
  code: string | null;
  rewardAfter: 'first' | 'every';
  rewardDays: number;
  channels: { catalog: boolean; cobrar: boolean };
  schedule: PromotionSchedule;
  startsAt: number | null;
  endsAt: number | null;
  maxUses: number | null;
}

export interface Promotion extends PromotionDesign {
  id: string;
  active: boolean;
}

export const MAX_PROMOTIONS = 40;
const TZ = 'America/Mexico_City';

const KINDS: PromotionKind[] = [
  'percent',
  'amount',
  'nxm',
  'price',
  'shipping',
];
const ACCESS: PromotionAccess[] = ['auto', 'code', 'reward'];
const SCOPES: PromotionScope[] = ['all', 'products'];

const int = (value: unknown, min: number, max: number, fallback: number) => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const text = (value: unknown, max: number) =>
  typeof value === 'string'
    ? value.replace(/\s+/g, ' ').trim().slice(0, max)
    : '';
const time = (value: unknown): string | null =>
  typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
    ? value
    : null;
const stamp = (value: unknown): number | null => {
  const n = Number(value);
  return value !== null && value !== '' && Number.isFinite(n) && n > 0
    ? Math.floor(n)
    : null;
};

export function normalizeCode(value: unknown): string {
  return typeof value === 'string'
    ? value
        .toUpperCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Z0-9-]/g, '')
        .slice(0, 20)
    : '';
}

export function sanitizePromotion(input: unknown): PromotionDesign {
  const raw = (input ?? {}) as Record<string, unknown>;
  const kind = KINDS.includes(raw['kind'] as PromotionKind)
    ? (raw['kind'] as PromotionKind)
    : 'percent';
  const access = ACCESS.includes(raw['access'] as PromotionAccess)
    ? (raw['access'] as PromotionAccess)
    : 'auto';
  let scope = SCOPES.includes(raw['scope'] as PromotionScope)
    ? (raw['scope'] as PromotionScope)
    : 'all';
  const targets = Array.isArray(raw['targets'])
    ? [
        ...new Set(
          raw['targets'].filter((t): t is string => typeof t === 'string'),
        ),
      ]
        .map((t) => t.slice(0, 80))
        .slice(0, 100)
    : [];
  if (scope !== 'all' && !targets.length) scope = 'all';
  const name = text(raw['name'], 60);
  if (!name) throw new BadRequestException('Ponle nonbre a la promosion.');

  const percent = int(raw['percent'], 0, 90, 0);
  const amountCents = int(raw['amountCents'], 0, 99_999_999, 0);
  const buy = int(raw['buy'], 2, 10, 2);
  const pay = int(raw['pay'], 1, 9, 1);
  if (kind === 'percent' && percent < 1)
    throw new BadRequestException('El desquento debe ser de 1% a 90%.');
  if ((kind === 'amount' || kind === 'price') && amountCents < 1)
    throw new BadRequestException(
      kind === 'amount'
        ? 'Escrive cuanto desquentas.'
        : 'Escrive el precio espesial.',
    );
  if (kind === 'nxm' && pay >= buy)
    throw new BadRequestException(
      'En "lleva N y paga M", M debe ser menor que N.',
    );
  if (kind === 'price' && scope === 'all')
    throw new BadRequestException('Elije los productos con precio espesial.');

  const code = access === 'code' ? normalizeCode(raw['code']) : null;
  if (access === 'code' && (!code || code.length < 3))
    throw new BadRequestException(
      'El codijo debe tener al menos 3 letras o numeros.',
    );

  const channelsRaw = (raw['channels'] ?? {}) as Record<string, unknown>;
  const cobrarOk = (kind === 'percent' || kind === 'amount') && scope === 'all';
  const channels = {
    catalog: channelsRaw['catalog'] !== false,
    cobrar: cobrarOk && channelsRaw['cobrar'] === true,
  };
  if (!channels.catalog && !channels.cobrar)
    throw new BadRequestException('Elije donde aplica: catalogo o Cobrar.');

  const scheduleRaw = (raw['schedule'] ?? {}) as Record<string, unknown>;
  const days = Array.isArray(scheduleRaw['days'])
    ? [
        ...new Set(
          scheduleRaw['days']
            .map(Number)
            .filter((d) => d >= 0 && d <= 6 && Number.isInteger(d)),
        ),
      ].sort((a, b) => a - b)
    : [];
  const from = time(scheduleRaw['from']);
  const to = time(scheduleRaw['to']);
  const startsAt = stamp(raw['startsAt']);
  const endsAt = stamp(raw['endsAt']);
  if (startsAt && endsAt && endsAt <= startsAt)
    throw new BadRequestException(
      'La fecha de fin debe ser despues del inicio.',
    );

  return {
    name,
    kind,
    percent: kind === 'percent' ? percent : 0,
    amountCents: kind === 'amount' || kind === 'price' ? amountCents : 0,
    buy: kind === 'nxm' ? buy : 0,
    pay: kind === 'nxm' ? pay : 0,
    scope,
    targets: scope === 'all' ? [] : targets,
    minCents: int(raw['minCents'], 0, 99_999_999, 0),
    access,
    code,
    rewardAfter: raw['rewardAfter'] === 'every' ? 'every' : 'first',
    rewardDays: int(raw['rewardDays'], 1, 365, 30),
    channels,
    schedule: {
      days: days.length === 7 ? [] : days,
      from: from && to ? from : null,
      to: from && to ? to : null,
    },
    startsAt,
    endsAt,
    maxUses:
      raw['maxUses'] === null ||
      raw['maxUses'] === '' ||
      raw['maxUses'] === undefined
        ? null
        : int(raw['maxUses'], 1, 1_000_000, 1),
  };
}

export function localClock(now: number): { day: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(
    get('weekday'),
  );
  return { day, minute: Number(get('hour')) * 60 + Number(get('minute')) };
}

const minutes = (hhmm: string) =>
  Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

export function isLive(promo: PromotionDesign, now: number): boolean {
  if (promo.startsAt && now < promo.startsAt) return false;
  if (promo.endsAt && now >= promo.endsAt) return false;
  const { day, minute } = localClock(now);
  const { days, from, to } = promo.schedule;
  if (from && to) {
    const a = minutes(from);
    const b = minutes(to);
    if (a <= b) {
      if (minute < a || minute >= b) return false;
      if (days.length && !days.includes(day)) return false;
    } else if (minute >= a) {
      if (days.length && !days.includes(day)) return false;
    } else if (minute < b) {
      if (days.length && !days.includes((day + 6) % 7)) return false;
    } else return false;
    return true;
  }
  return !days.length || days.includes(day);
}

export function describe(promo: PromotionDesign): string {
  const money = (cents: number) =>
    `$${(cents / 100).toLocaleString('es-MX', { maximumFractionDigits: 2 })}`;
  const where = promo.scope === 'all' ? '' : ' en productos elegidos';
  const what = {
    percent: `${promo.percent}% de descuento${where}`,
    amount: `${money(promo.amountCents)} menos${where}`,
    nxm: `${promo.buy}x${promo.pay}${where}`,
    price: `Precio especial de ${money(promo.amountCents)}${where}`,
    shipping: 'Envío gratis',
  }[promo.kind];
  const min = promo.minCents
    ? ` en compras desde ${money(promo.minCents)}`
    : '';
  return `${what}${min}`;
}

export interface AppliedPromotion {
  id: string;
  name: string;
  kind: PromotionKind;
  discountCents: number;
  code: string | null;
}

export function amountDiscount(promo: PromotionDesign, cents: number): number {
  if (cents < promo.minCents) return 0;
  if (promo.kind === 'percent')
    return Math.round((cents * promo.percent) / 100);
  if (promo.kind === 'amount') return Math.min(promo.amountCents, cents - 1);
  return 0;
}
