import { findTutorials, strongTutorial } from './tutorials.js';

export type Intent =
  | 'tutoriales'
  | 'comercios'
  | 'clientes'
  | 'ventas'
  | 'reporte'
  | 'pendientes'
  | 'catalogos'
  | 'promociones'
  | 'ayuda'
  | 'guia'
  | 'saludo'
  | 'desconocido';

export interface Range {
  from: number | null;
  to: number;
  label: string;
}

export const COMMANDS: Array<{
  command: string;
  intent: Intent;
  hint: string;
  needsBusiness: boolean;
}> = [
  {
    command: '/comercios',
    intent: 'comercios',
    hint: 'Tus negocios con lo que llevan hoy',
    needsBusiness: false,
  },
  {
    command: '/ventas',
    intent: 'ventas',
    hint: 'Cuánto vendiste (hoy, semana, mes…)',
    needsBusiness: true,
  },
  {
    command: '/clientes',
    intent: 'clientes',
    hint: 'Cuántos clientes te compraron',
    needsBusiness: true,
  },
  {
    command: '/reporte',
    intent: 'reporte',
    hint: 'Reporte de ventas de un negocio o catálogo',
    needsBusiness: true,
  },
  {
    command: '/pendientes',
    intent: 'pendientes',
    hint: 'Cobros que siguen sin pagarse',
    needsBusiness: true,
  },
  {
    command: '/catalogos',
    intent: 'catalogos',
    hint: 'Tus catálogos y sus pedidos',
    needsBusiness: true,
  },
  {
    command: '/promos',
    intent: 'promociones',
    hint: 'Promociones activas',
    needsBusiness: true,
  },
  {
    command: '/ayuda',
    intent: 'ayuda',
    hint: 'Qué le puedes preguntar a Cobra',
    needsBusiness: false,
  },
];

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9ñ\s/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const has = (text: string, ...words: string[]) =>
  words.some((w) => text.includes(w));

export function intentOf(raw: string): Intent {
  const text = normalize(raw);
  const command = text.match(/^\/([a-z]+)/)?.[1];
  if (command) {
    if (command.startsWith('comerci') || command.startsWith('negocio'))
      return 'comercios';
    if (command.startsWith('venta')) return 'ventas';
    if (command.startsWith('client')) return 'clientes';
    if (command.startsWith('report')) return 'reporte';
    if (command.startsWith('pendiente') || command.startsWith('deben'))
      return 'pendientes';
    if (command.startsWith('catalog')) return 'catalogos';
    if (command.startsWith('promo')) return 'promociones';
    if (
      command.startsWith('tutorial') ||
      command.startsWith('guia') ||
      command.startsWith('aprend')
    )
      return text.split(' ').length > 1 && findTutorials(raw).length
        ? 'guia'
        : 'tutoriales';
    return 'ayuda';
  }
  if (text.startsWith('como ') && /^\s*c[oó]mo:/i.test(raw)) return 'guia';
  if (
    has(
      text,
      'tutoriales',
      'que me puedes ensenar',
      'todas las guias',
      'lista de guias',
    )
  )
    return 'tutoriales';
  if (has(text, 'reporte', 'resumen de', 'informe')) return 'reporte';
  if (
    /\b(como|ensename|ensenar|tutorial|paso a paso|que es|para que|donde|ayudame a|aprender|configuro|configurar|explicame)\b/.test(
      text,
    ) &&
    findTutorials(raw).length
  )
    return 'guia';
  if (
    !has(
      text,
      'cuant',
      'total',
      'vendi',
      'reporte',
      'quien',
      'cuales',
      'dime',
      'muestrame',
    ) &&
    strongTutorial(raw)
  )
    return 'guia';
  if (has(text, 'cliente')) return 'clientes';
  if (
    has(
      text,
      'me deben',
      'me debe',
      'debe',
      'adeud',
      'pendiente',
      'sin pagar',
      'no me han pagado',
      'por cobrar',
    )
  )
    return 'pendientes';
  if (has(text, 'promo', 'descuento', 'cupon')) return 'promociones';
  if (has(text, 'catalogo', 'pedido')) return 'catalogos';
  if (
    has(
      text,
      'vend',
      'venta',
      'cobr',
      'gane',
      'ingreso',
      'dinero',
      'cuanto llevo',
    )
  )
    return 'ventas';
  if (has(text, 'negocios', 'comercios', 'mis negocios', 'mis comercios'))
    return 'comercios';
  if (findTutorials(raw).length) return 'guia';
  if (
    /\b(como|ensename|tutorial|paso a paso|donde|ayudame a|aprender)\b/.test(
      text,
    )
  )
    return 'guia';
  if (/^(hola|buenas|buenos dias|buenas tardes|que tal|hey)\b/.test(text))
    return 'saludo';
  if (has(text, 'ayuda', 'que puedes', 'que sabes')) return 'ayuda';
  return 'desconocido';
}

const MX_OFFSET = 6 * 60 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;

export function startOfDay(at: number): number {
  return Math.floor((at - MX_OFFSET) / DAY) * DAY + MX_OFFSET;
}

export function rangeOf(
  raw: string,
  now: number,
  fallback: 'hoy' | '30' | 'todo',
): Range {
  const text = normalize(raw);
  const today = startOfDay(now);
  const days = text.match(/(?:ultimos?|pasados?)\s+(\d{1,3})\s+dias/);
  if (days) {
    const n = Math.max(1, Number(days[1]));
    return {
      from: today - (n - 1) * DAY,
      to: now,
      label: `los últimos ${n} días`,
    };
  }
  if (has(text, 'antier', 'anteayer'))
    return { from: today - 2 * DAY, to: today - DAY, label: 'antier' };
  if (has(text, 'ayer')) return { from: today - DAY, to: today, label: 'ayer' };
  if (has(text, 'hoy')) return { from: today, to: now, label: 'hoy' };
  if (has(text, 'semana'))
    return { from: today - 6 * DAY, to: now, label: 'los últimos 7 días' };
  if (has(text, 'este mes', 'del mes', 'mes')) {
    const local = new Date(now - MX_OFFSET);
    const first =
      Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) + MX_OFFSET;
    return { from: first, to: now, label: 'este mes' };
  }
  if (has(text, 'ano', 'año')) {
    const local = new Date(now - MX_OFFSET);
    return {
      from: Date.UTC(local.getUTCFullYear(), 0, 1) + MX_OFFSET,
      to: now,
      label: 'este año',
    };
  }
  if (has(text, 'siempre', 'todo el tiempo', 'historico', 'total'))
    return { from: null, to: now, label: 'desde siempre' };
  if (fallback === 'hoy') return { from: today, to: now, label: 'hoy' };
  if (fallback === '30')
    return { from: today - 29 * DAY, to: now, label: 'los últimos 30 días' };
  return { from: null, to: now, label: 'desde siempre' };
}

const STOP = new Set([
  'catalogo',
  'catalogos',
  'negocio',
  'negocios',
  'comercio',
  'comercios',
  'tienda',
  'clientes',
  'cliente',
  'ventas',
  'venta',
  'reporte',
  'cuantos',
  'cuanto',
  'ultimas',
  'ultimos',
  'genera',
  'generame',
  'dame',
  'semana',
  'hoy',
  'ayer',
  'pendientes',
  'promos',
  'promociones',
  'compraron',
]);

function distance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [
    i,
    ...Array<number>(b.length).fill(0),
  ]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
  return dp[a.length][b.length];
}

export function mentionScore(raw: string, name: string): number {
  const text = normalize(raw);
  const target = normalize(name);
  if (!target) return 0;
  if (text.includes(target)) return 10 + target.length;
  const flat = target.replace(/\s/g, '');
  const words = text
    .split(' ')
    .filter((w) => w.length >= 3 && !STOP.has(w) && !w.startsWith('/'));
  let score = 0;
  for (const word of words) {
    if (word === flat) score = Math.max(score, 9);
    else if (flat.length >= 5 && distance(word, flat) <= 2)
      score = Math.max(score, 7);
    for (const part of target
      .split(' ')
      .filter((p) => p.length >= 4 && !STOP.has(p))) {
      if (word === part) score = Math.max(score, 6);
      else if (word.startsWith(part) || part.startsWith(word))
        score = Math.max(score, 4);
      else if (part.length >= 5 && distance(word, part) <= 1)
        score = Math.max(score, 3);
    }
  }
  return score;
}

export function bestMatch<T extends { name: string }>(
  raw: string,
  items: T[],
): T | null {
  let best: { item: T; score: number } | null = null;
  for (const item of items) {
    const score = mentionScore(raw, item.name);
    if (score > 0 && (!best || score > best.score)) best = { item, score };
  }
  return best?.item ?? null;
}
