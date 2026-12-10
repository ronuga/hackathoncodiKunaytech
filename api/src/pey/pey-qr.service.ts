import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';

const PEY_TIMEOUT_MS = 10_000;

export interface QrRequest {
  amount: number;
  concept: string;
  expiration: number;
  numRef?: string;
}

export interface CreatedQr {
  id: string;
  qrString: string;
  expiresAt: number | null;
}

export interface QrStatus {
  status: 'pending' | 'paid';
  amount?: number;
  paidAt?: number;
  payer?: PayerInfo | null;
}

export interface PayerInfo {
  clabe: string;
  bankCode: number | null;
  accountType: number | null;
}

interface PeyError {
  error?: { message?: string; type?: string; requestId?: string };
}

export interface PushRequest {
  amount: number;
  concept: string;
  expiration: number;
  numRef?: string;
  phoneNumber: string;
}

export interface LinkRequest {
  amount: number;
  successUrl: string;
  backUrl: string;
  clientReferenceId: string;
  concept: string;
}

interface PeyTransactions {
  items?: Array<{
    status?: string;
    amount?: number;
    datePaid?: number;
    metadata?: unknown;
  }>;
}

@Injectable()
export class PeyQrService {
  private readonly logger = new Logger(PeyQrService.name);
  private readonly apiUrl: string;

  constructor(config: ConfigService<Env, true>) {
    this.apiUrl = config.get('PEY_API_URL', { infer: true });
  }

  async create(apiKey: string, qr: QrRequest): Promise<CreatedQr> {
    const body: Record<string, unknown> = {
      amount: qr.amount,
      concept: qr.concept,
      expiration: qr.expiration,
    };
    if (qr.numRef) body.numRef = qr.numRef;

    const res = await this.call(apiKey, '/codi/qr', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    if (res.status !== 201 && res.status !== 200) {
      return this.fail(res, 'crear el QR');
    }
    const data = (await res.json()) as { id?: unknown; qrString?: unknown };
    if (typeof data.id !== 'string' || typeof data.qrString !== 'string') {
      this.logger.error('Pey respondio sin id o qrString al crear un QR');
      throw new BadGatewayException('Pey no regreso el QR. Intenta de nuebo.');
    }
    return {
      id: data.id,
      qrString: data.qrString,
      expiresAt: qr.expiration > 0 ? Date.now() + qr.expiration * 1000 : null,
    };
  }

  async status(apiKey: string, id: string): Promise<QrStatus> {
    const res = await this.call(
      apiKey,
      `/transaction/codi/qr/${encodeURIComponent(id)}`,
      { method: 'GET' },
    );
    if (res.status === 404) return { status: 'pending' };
    if (res.status !== 200) return this.fail(res, 'revisar el pago');

    const data = (await res.json()) as PeyTransactions;
    const paid = data.items?.find((item) => item.status === 'PAID');
    if (!paid) return { status: 'pending' };
    const payer = payerFrom(paid.metadata);
    return {
      status: 'paid',
      amount: paid.amount,
      paidAt: paid.datePaid ? paid.datePaid * 1000 : Date.now(),
      ...(payer ? { payer } : {}),
    };
  }

  async push(
    apiKey: string,
    push: PushRequest,
  ): Promise<{ transactionId: string }> {
    const body: Record<string, unknown> = {
      amount: push.amount,
      phoneNumber: push.phoneNumber,
      concept: push.concept,
      expiration: push.expiration,
    };
    if (push.numRef) body.numRef = push.numRef;
    const res = await this.call(apiKey, '/codi/pn', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    if (res.status !== 200 && res.status !== 201) {
      return this.fail(res, 'mandar la notificasion');
    }
    const data = (await res.json()) as { transactionId?: unknown };
    if (typeof data.transactionId !== 'string') {
      throw new BadGatewayException(
        'Pey no confirmo la notificasion. Intenta de nuebo.',
      );
    }
    return { transactionId: data.transactionId };
  }

  async transaction(apiKey: string, id: string): Promise<QrStatus> {
    const res = await this.call(
      apiKey,
      `/transaction/${encodeURIComponent(id)}`,
      {
        method: 'GET',
      },
    );
    if (res.status === 404) return { status: 'pending' };
    if (res.status !== 200) return this.fail(res, 'revisar el pago');
    const data = (await res.json()) as {
      status?: string;
      amount?: number;
      datePaid?: number;
      metadata?: unknown;
    };
    if (data.status !== 'PAID') return { status: 'pending' };
    const payer = payerFrom(data.metadata);
    return {
      status: 'paid',
      amount: data.amount,
      paidAt: data.datePaid ? data.datePaid * 1000 : Date.now(),
      ...(payer ? { payer } : {}),
    };
  }

  async createLink(
    apiKey: string,
    link: LinkRequest,
  ): Promise<{ id: string; url: string }> {
    const res = await this.call(apiKey, '/payment-link/create', {
      method: 'POST',
      body: JSON.stringify({
        amount: link.amount,
        successUrl: link.successUrl,
        backUrl: link.backUrl,
        clientReferenceId: link.clientReferenceId,
        metadata: { concept: link.concept },
      }),
    });
    if (res.status !== 200 && res.status !== 201)
      return this.fail(res, 'crear el link');
    const data = (await res.json()) as { id?: unknown; url?: unknown };
    if (
      typeof data.id !== 'string' ||
      typeof data.url !== 'string' ||
      !data.url.startsWith('https://')
    ) {
      throw new BadGatewayException(
        'Pey no regreso el link. Intenta de nuebo.',
      );
    }
    return { id: data.id, url: data.url };
  }

  async linkStatus(apiKey: string, id: string): Promise<QrStatus> {
    const res = await this.call(
      apiKey,
      `/payment-link/${encodeURIComponent(id)}`,
      {
        method: 'GET',
      },
    );
    if (res.status === 404) return { status: 'pending' };
    if (res.status !== 200) return this.fail(res, 'revisar el pago');
    const data = (await res.json()) as {
      status?: string;
      amount?: number;
      transactions?: Array<{ datePaid?: number; metadata?: unknown }>;
    };
    if (data.status !== 'paid') return { status: 'pending' };
    const last = data.transactions?.at(-1);
    const payer = payerFrom(last?.metadata);
    return {
      status: 'paid',
      amount: data.amount,
      paidAt: last?.datePaid ? last.datePaid * 1000 : Date.now(),
      ...(payer ? { payer } : {}),
    };
  }

  private async call(
    apiKey: string,
    path: string,
    init: RequestInit,
  ): Promise<Response> {
    try {
      return await fetch(`${this.apiUrl}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(PEY_TIMEOUT_MS),
      });
    } catch (err) {
      this.logger.warn(`No se pudo contactar a Pey: ${(err as Error).message}`);
      throw new BadGatewayException(
        'No pudimos contactar a Pey. Rebisa tu conexion e intenta de nuevo.',
      );
    }
  }

  private async fail(res: Response, action: string): Promise<never> {
    const data = (await res.json().catch(() => ({}))) as PeyError;
    const message = data.error?.message;
    const requestId = data.error?.requestId;
    this.logger.warn(
      `Pey respondio ${res.status} al ${action}${requestId ? ` (${requestId})` : ''}: ${
        message ?? data.error?.type ?? 'sin detalle'
      }`,
    );
    if (res.status === 401 || res.status === 403) {
      throw new UnprocessableEntityException({
        code: 'pey_rejected',
        message: 'Pey ya no asepta tu yave. Vuelve a conectar tu cuenta.',
      });
    }
    if (res.status === 400) {
      throw new BadRequestException(
        message
          ? `Pey no asepto el cobro: ${message}`
          : 'Pey no asepto el cobro.',
      );
    }
    if (res.status === 404)
      throw new NotFoundException('No encontramos ese QR, buelve a intentar.');
    if (res.status >= 500) {
      throw new BadGatewayException(
        action === 'crear el QR'
          ? 'Pey no pudo jenerar el QR. Rebisa en tu portal de Pey que tu cuenta bancaria este activa para CoDi.'
          : 'Pey no pudo conpletar la operasion. Intenta de nuevo en un momento.',
      );
    }
    throw new BadGatewayException(
      'Pey no esta respondiendo. Intenta de nuebo en un momento.',
    );
  }
}

function payerFrom(metadata: unknown): PayerInfo | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const data = metadata as Record<string, unknown>;
  const raw = data['clabe'];
  const clabe = typeof raw === 'string' ? raw.replace(/\D/g, '') : '';
  if (clabe.length !== 18) return null;
  return {
    clabe,
    bankCode: numberOrNull(data['bankCode']),
    accountType: numberOrNull(data['accountType']),
  };
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
