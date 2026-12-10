export const STAMP_ICONS = [
  'check',
  'star',
  'heart',
  'cup',
  'bag',
  'gift',
] as const;
export type StampIcon = (typeof STAMP_ICONS)[number];

export interface LoyaltyMilestone {
  at: number;
  reward: string;
}

export const MAX_MILESTONES = 4;

export interface LoyaltyDesign {
  title: string;
  stamps: number;
  reward: string;
  rewards: LoyaltyMilestone[];
  minCents: number;
  color: string;
  icon: StampIcon;
  terms: string;
}

export const DEFAULT_DESIGN: LoyaltyDesign = {
  title: 'Tarjeta de lealtad',
  stamps: 10,
  reward: '',
  rewards: [],
  minCents: 0,
  color: '#5ef2b6',
  icon: 'check',
  terms: '',
};

function text(value: unknown, max: number): string {
  return typeof value === 'string'
    ? value.replace(/\s+/g, ' ').trim().slice(0, max)
    : '';
}

export function sanitizeDesign(raw: unknown): LoyaltyDesign {
  const input = (raw ?? {}) as Record<string, unknown>;
  const asked = Math.round(Number(input['stamps']));
  const stamps = Number.isFinite(asked)
    ? Math.min(20, Math.max(3, asked))
    : DEFAULT_DESIGN.stamps;
  const min = Math.round(Number(input['minCents']));
  const color = typeof input['color'] === 'string' ? input['color'] : '';
  const icon = input['icon'];
  const seen = new Set<number>();
  const list: unknown[] = Array.isArray(input['rewards'])
    ? input['rewards']
    : [];
  const rewards: LoyaltyMilestone[] = list
    .map((item) => {
      const one = (item ?? {}) as Record<string, unknown>;
      return {
        at: Math.round(Number(one['at'])),
        reward: text(one['reward'], 80),
      };
    })
    .filter((m) => {
      if (!Number.isInteger(m.at) || m.at < 1 || m.at >= stamps) return false;
      if (!m.reward || seen.has(m.at)) return false;
      seen.add(m.at);
      return true;
    })
    .sort((a, b) => a.at - b.at)
    .slice(0, MAX_MILESTONES);
  return {
    title: text(input['title'], 40) || DEFAULT_DESIGN.title,
    stamps,
    reward: text(input['reward'], 80),
    rewards,
    minCents: Number.isFinite(min) ? Math.min(10_000_000, Math.max(0, min)) : 0,
    color: /^#[0-9a-f]{6}$/i.test(color)
      ? color.toLowerCase()
      : DEFAULT_DESIGN.color,
    icon: (STAMP_ICONS as readonly unknown[]).includes(icon)
      ? (icon as StampIcon)
      : DEFAULT_DESIGN.icon,
    terms: text(input['terms'], 200),
  };
}

export function parseDesign(raw: string | null): LoyaltyDesign {
  if (!raw) return { ...DEFAULT_DESIGN };
  try {
    return sanitizeDesign(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_DESIGN };
  }
}

export interface PendingReward {
  at: number;
  reward: string;
  cycle: number;
}

export interface LoyaltyProgress {
  customerId: string;
  earned: number;
  redeemed: number;
  current: number;
  available: number;
  pending: PendingReward[];
  next: { at: number; missing: number; reward: string } | null;
  lastAt: number | null;
}

export function progressOf(
  design: LoyaltyDesign,
  customerId: string,
  earned: number,
  finals: number,
  given: Set<string>,
  lastAt: number | null,
): LoyaltyProgress {
  const stamps = design.stamps;
  const left = Math.max(0, earned - finals * stamps);
  const available = Math.floor(left / stamps);
  const current = available > 0 ? stamps : left;
  const pending: PendingReward[] = [];
  const lastCycle = finals + available;
  for (let cycle = 0; cycle <= lastCycle; cycle++) {
    const reached = cycle < lastCycle ? stamps : left - available * stamps;
    for (const m of design.rewards) {
      if (m.at <= reached && !given.has(`${cycle}:${m.at}`))
        pending.push({ at: m.at, reward: m.reward, cycle });
    }
  }
  const upcoming =
    available > 0
      ? null
      : (design.rewards.find((m) => m.at > current) ?? {
          at: stamps,
          reward: design.reward,
        });
  return {
    customerId,
    earned,
    redeemed: finals,
    current,
    available,
    pending,
    next: upcoming
      ? {
          at: upcoming.at,
          missing: upcoming.at - current,
          reward: upcoming.reward,
        }
      : null,
    lastAt,
  };
}
