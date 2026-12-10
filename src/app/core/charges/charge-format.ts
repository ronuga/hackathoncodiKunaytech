import type { Charge, ChargeMethod, ChargeStatus } from './charges.service';

export function money(amount: number): string {
  return (
    '$' + amount.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  );
}

export function moneyFromCents(cents: number): string {
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

export function isCatalogCharge(charge: { concept: string }): boolean {
  return charge.concept.trim().toLowerCase().startsWith('catálogo');
}

export function phoneText(phone: string): string {
  return phone.length === 10
    ? `+52 ${phone.slice(0, 2)} ${phone.slice(2, 6)} ${phone.slice(6)}`
    : phone;
}

export const METHOD_LABEL: Record<ChargeMethod, string> = {
  qr: 'QR CoDi',
  push: 'Cobro al celular',
  link: 'Link de pago',
};

export const METHOD_ICON: Record<ChargeMethod, string> = {
  qr: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3M21 14v.01M14 21h7v-4',
  push: 'M9 2h6a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3zM11 18h2',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
};

export const STATUS_LABEL: Record<ChargeStatus, string> = {
  pending: 'Pendiente',
  paid: 'Pagado',
  expired: 'Vencido',
  canceled: 'Cancelado',
};

export const STATUS_BADGE: Record<ChargeStatus, string> = {
  pending: 'bg-[#fff1d6] text-[#8a5200]',
  paid: 'bg-[#dcfbee] text-forest',
  expired: 'bg-[#fde8e8] text-[#b91c1c]',
  canceled: 'bg-[#fde8e8] text-[#b91c1c]',
};

export function chargeWho(charge: Pick<Charge, 'phone' | 'phoneLast4' | 'method'>): string {
  if (charge.phone) return phoneText(charge.phone);
  if (charge.phoneLast4) return `Celular ••${charge.phoneLast4}`;
  return METHOD_LABEL[charge.method];
}

export function when(at: number, now = Date.now()): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' });
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(date) - day(new Date(now))) / 86_400_000);
  if (diff === 0) return `Hoy ${time}`;
  if (diff === -1) return `Ayer ${time}`;
  if (diff === 1) return `Mañana ${time}`;
  const dayText = date.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
  return `${dayText.replace('.', '')} ${time}`;
}

export function timeLeft(at: number, now = Date.now()): string {
  const minutes = Math.max(1, Math.ceil((at - now) / 60_000));
  if (minutes < 60) return `en ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `en ${hours} h`;
  return `en ${Math.round(hours / 24)} días`;
}
