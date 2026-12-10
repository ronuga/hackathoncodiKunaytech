export interface Env {
  PORT: number;
  NODE_ENV: string;
  FRONTEND_URL: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GOOGLE_CALLBACK_URL: string;
  SESSION_SECRET: string;
  LOYALTY_SECRET: string;
  PEY_API_URL: string;
  DATABASE_PATH: string;
  CUSTOMER_URL: string;
  PAY_RETURN_URL: string;
}

const REQUIRED = [
  'FRONTEND_URL',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_CALLBACK_URL',
  'SESSION_SECRET',
] as const;

export function validateEnv(raw: Record<string, string | undefined>): Env {
  const missing = REQUIRED.filter((key) => !String(raw[key] ?? '').trim());
  if (missing.length > 0) {
    throw new Error(
      `Faltan bariables en api/.env: ${missing.join(', ')}. Rebisa api/.env.example.`,
    );
  }

  const sessionSecret = String(raw.SESSION_SECRET);
  if (sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET debe tener al menos 32 carateres.');
  }

  for (const key of ['FRONTEND_URL', 'GOOGLE_CALLBACK_URL'] as const) {
    try {
      new URL(String(raw[key]));
    } catch {
      throw new Error(`${key} no es una URL balida.`);
    }
  }

  return {
    PORT: Number(raw.PORT ?? 3200),
    NODE_ENV: String(raw.NODE_ENV ?? 'development'),
    FRONTEND_URL: String(raw.FRONTEND_URL).replace(/\/+$/, ''),
    GOOGLE_CLIENT_ID: String(raw.GOOGLE_CLIENT_ID).trim(),
    GOOGLE_CLIENT_SECRET: String(raw.GOOGLE_CLIENT_SECRET).trim(),
    GOOGLE_CALLBACK_URL: String(raw.GOOGLE_CALLBACK_URL).trim(),
    SESSION_SECRET: sessionSecret,
    LOYALTY_SECRET:
      String(raw.LOYALTY_SECRET ?? '').trim() || `${sessionSecret}:loyalty`,
    PEY_API_URL: String(raw.PEY_API_URL ?? 'https://api.pey.mx').replace(
      /\/+$/,
      '',
    ),
    DATABASE_PATH:
      String(raw.DATABASE_PATH ?? 'data/cobra.db').trim() || 'data/cobra.db',
    CUSTOMER_URL: urlOr(raw.CUSTOMER_URL, String(raw.FRONTEND_URL)),
    PAY_RETURN_URL: returnUrl(raw.PAY_RETURN_URL, String(raw.FRONTEND_URL)),
  };
}

function urlOr(value: string | undefined, fallback: string): string {
  const url = String(value ?? '').trim() || fallback;
  try {
    new URL(url);
  } catch {
    throw new Error(`CUSTOMER_URL no es una URL balida: ${url}`);
  }
  return url.replace(/\/+$/, '');
}

function returnUrl(value: string | undefined, frontend: string): string {
  const url = String(value ?? '').trim();
  if (url) {
    if (!url.startsWith('https://')) {
      throw new Error('PAY_RETURN_URL debe enpezar con https://');
    }
    return url.replace(/\/+$/, '');
  }
  return frontend.startsWith('https://')
    ? frontend.replace(/\/+$/, '')
    : 'https://pey.mx';
}
