export interface PeyAccount {
  apiKey: string;
  alias: string;
  last4?: string;
  verified: boolean;
}

export interface PeyAccountSummary {
  connected: boolean;
  alias?: string;
  last4?: string;
  keyHint?: string;
  verified?: boolean;
}

export function summarize(account: PeyAccount | null): PeyAccountSummary {
  if (!account) return { connected: false };
  return {
    connected: true,
    alias: account.alias,
    ...(account.last4 ? { last4: account.last4 } : {}),
    keyHint: account.apiKey.slice(-4),
    verified: account.verified,
  };
}
