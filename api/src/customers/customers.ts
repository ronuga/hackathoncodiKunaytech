export const BANKS: Record<number, string> = {
  40002: 'Banamex',
  40012: 'BBVA',
  40014: 'Santander',
  40021: 'HSBC',
  40030: 'BanBajío',
  40036: 'Inbursa',
  40044: 'Scotiabank',
  40058: 'Banregio',
  40062: 'Afirme',
  40072: 'Banorte',
  40127: 'Banco Azteca',
  40130: 'Compartamos',
  40137: 'BanCoppel',
  90638: 'Nu',
  90646: 'STP',
  90722: 'Mercado Pago',
};

export type CustomerSegment = 'frecuente' | 'nuevo' | 'dormido' | 'ocasional';

export const DAY = 24 * 60 * 60 * 1000;
export const SLEEP_DAYS = 30;
export const NEW_DAYS = 14;
export const FREQUENT_VISITS = 3;

export function segmentOf(
  visits: number,
  firstAt: number,
  lastAt: number,
  now: number,
): CustomerSegment {
  if (now - lastAt > SLEEP_DAYS * DAY) return 'dormido';
  if (visits >= FREQUENT_VISITS) return 'frecuente';
  if (now - firstAt <= NEW_DAYS * DAY) return 'nuevo';
  return 'ocasional';
}
