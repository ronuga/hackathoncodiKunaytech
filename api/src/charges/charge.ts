export type ChargeMethod = 'qr' | 'push' | 'link';
export type ChargeStatus = 'pending' | 'paid' | 'expired' | 'canceled';

export interface PublicCharge {
  id: string;
  method: ChargeMethod;
  amount: number;
  concept: string;
  status: ChargeStatus;
  expiresAt: number | null;
  paidAt: number | null;
  qrString: string | null;
  business: { name: string; logoUrl: string | null } | null;
  tutorialAt: number | null;
}

export interface Charge extends PublicCharge {
  linkUrl: string | null;
  phoneLast4: string | null;
  customerUrl: string;
  createdAt: number;
  phone: string | null;
  numRef: string | null;
  expiration: number;
  businessId: string | null;
  customerId: string | null;
  caja: string | null;
  seller: string | null;
}

export type ChargeEventKind =
  | 'created'
  | 'whatsapp'
  | 'link_copied'
  | 'qr_image'
  | 'customer_screen'
  | 'phone_qr'
  | 'tutorial'
  | 'opened'
  | 'replaced'
  | 'regenerated'
  | 'paid'
  | 'expired'
  | 'canceled';

export interface ChargeEvent {
  kind: ChargeEventKind;
  detail: string | null;
  at: number;
}

export interface ChargeDetail extends Charge {
  events: ChargeEvent[];
  replaces: { id: string; method: ChargeMethod } | null;
  followedBy: string | null;
}

export interface ChargeList {
  items: Charge[];
  totals: {
    paid: number;
    pending: number;
    paidToday: number;
    learnedThisMonth: number;
  };
  total: number;
  nextCursor: string | null;
}

export interface PaymentCheck {
  paid: Charge[];
  pending: Charge[];
  from: number;
  to: number;
}
