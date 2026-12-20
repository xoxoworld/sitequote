import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { paymentsEnabled } from './payment-rules.js';

export interface TossPayment {
  paymentKey: string;
  orderId: string;
  status:
    | 'READY'
    | 'IN_PROGRESS'
    | 'WAITING_FOR_DEPOSIT'
    | 'DONE'
    | 'CANCELED'
    | 'PARTIAL_CANCELED'
    | 'ABORTED'
    | 'EXPIRED';
  totalAmount: number;
  balanceAmount: number;
  method: string | null;
  approvedAt: string | null;
  receipt: { url: string } | null;
  cancels:
    | {
        transactionKey: string;
        cancelAmount: number;
        cancelReason: string;
        canceledAt: string;
      }[]
    | null;
}

export type TossResult<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      kind: 'rejected';
      status: number;
      code: string;
      message: string;
    }
  | {
      ok: false;
      kind: 'unknown';
      reason: 'timeout' | 'network' | 'server' | 'config';
    };

/** Toss refusing our secret key itself (wrong key, IP not on its allowlist), not the payment. */
const KEY_REFUSED = new Set([
  'UNAUTHORIZED_KEY',
  'API_KEY_ACCESS_DENIED',
  'INVALID_API_KEY',
  'INCORRECT_BASIC_AUTH_FORMAT',
]);

/**
 * The only code that talks to Toss Payments. Never throws: a 4xx is `rejected` (Toss said no),
 * a 5xx, 429, a 409 for a request still in progress, a success without a payment, a timeout or a
 * network failure is `unknown` (the outcome is not known; reconcile decides). So is Toss refusing
 * our own secret key (`config`): the payment was never judged, and reconcile retries once the key
 * or its IP allowlist is fixed.
 */
@Injectable()
export class TossClient implements OnModuleInit {
  private readonly logger = new Logger('Toss');
  private readonly secretKey: string | undefined;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly keysAreSet: boolean;
  private readonly on: boolean;

  constructor(config: ConfigService<Env, true>) {
    const clientKey = config.get('TOSS_CLIENT_KEY', { infer: true });
    this.secretKey = config.get('TOSS_SECRET_KEY', { infer: true });
    this.baseUrl = config.get('TOSS_API_URL', { infer: true });
    this.timeoutMs = config.get('TOSS_TIMEOUT_MS', { infer: true });
    this.keysAreSet = !!clientKey && !!this.secretKey;
    this.on = paymentsEnabled({
      TOSS_CLIENT_KEY: clientKey,
      TOSS_SECRET_KEY: this.secretKey,
    });
  }

  /** Whether payments are on (a pair of Toss test keys): the one source for every module. */
  get enabled(): boolean {
    return this.on;
  }

  onModuleInit(): void {
    if (this.keysAreSet && !this.on)
      this.logger.warn(
        'Toss keys are set but are not test keys; payments stay off',
      );
  }

  /**
   * Keyed by order and payment: a repeat of the same confirm gets Toss's first answer (no double
   * approve), while a different paymentKey for the order (after a bogus one, whose error Toss
   * would replay for 15 days under an order-only key) gets its own answer. At most 64 + 1 + 200
   * characters, under Toss's 300.
   */
  confirm(i: { paymentKey: string; orderId: string; amount: number }) {
    return this.call(
      'confirm',
      i.orderId,
      'POST',
      '/v1/payments/confirm',
      i,
      `${i.orderId}:${i.paymentKey}`,
    );
  }

  getPayment(paymentKey: string) {
    return this.call(
      'getPayment',
      paymentKey,
      'GET',
      `/v1/payments/${encodeURIComponent(paymentKey)}`,
    );
  }

  getByOrderId(orderId: string) {
    return this.call(
      'getByOrderId',
      orderId,
      'GET',
      `/v1/payments/orders/${encodeURIComponent(orderId)}`,
    );
  }

  cancel(
    paymentKey: string,
    i: { amount: number; reason: string; idempotencyKey: string },
  ) {
    return this.call(
      'cancel',
      paymentKey,
      'POST',
      `/v1/payments/${encodeURIComponent(paymentKey)}/cancel`,
      { cancelAmount: i.amount, cancelReason: i.reason },
      i.idempotencyKey,
    );
  }

  private async call(
    op: string,
    ref: string,
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    idempotencyKey?: string,
  ): Promise<TossResult<TossPayment>> {
    const started = Date.now();
    const done = <R extends TossResult<TossPayment>>(
      result: R,
      detail: string,
    ): R => {
      this.logger.log(`${op} ${ref} ${detail} ${Date.now() - started}ms`);
      return result;
    };
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Basic ${Buffer.from(`${this.secretKey ?? ''}:`).toString('base64')}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const timedOut = err instanceof Error && err.name === 'TimeoutError';
      const reason = timedOut ? 'timeout' : 'network';
      return done({ ok: false, kind: 'unknown', reason }, reason);
    }
    if (res.status >= 500) {
      await res.body?.cancel().catch(() => undefined);
      return done(
        { ok: false, kind: 'unknown', reason: 'server' },
        `${res.status}`,
      );
    }
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      // A body that is not JSON after the status arrived: the outcome is not known.
      return done({ ok: false, kind: 'unknown', reason: 'server' }, 'bad-body');
    }
    if (!res.ok) {
      const e = (json ?? {}) as { code?: unknown; message?: unknown };
      const code = typeof e.code === 'string' ? e.code : 'UNKNOWN';
      // Rate limited, or the first request with this key is still running: no answer yet.
      if (
        res.status === 429 ||
        (res.status === 409 && code === 'IDEMPOTENT_REQUEST_PROCESSING')
      )
        return done(
          { ok: false, kind: 'unknown', reason: 'server' },
          `${res.status} ${code}`,
        );
      if (KEY_REFUSED.has(code)) {
        this.logger.error(
          `${op} ${ref}: Toss refused our secret key (${res.status} ${code}); check TOSS_SECRET_KEY and the key's IP allowlist`,
        );
        return done(
          { ok: false, kind: 'unknown', reason: 'config' },
          `${res.status} ${code}`,
        );
      }
      return done(
        {
          ok: false,
          kind: 'rejected',
          status: res.status,
          code,
          message: typeof e.message === 'string' ? e.message : '',
        },
        `${res.status} ${code}`,
      );
    }
    const p = (json ?? {}) as Partial<TossPayment>;
    if (
      typeof p.paymentKey !== 'string' ||
      typeof p.status !== 'string' ||
      typeof p.totalAmount !== 'number'
    )
      // A success without a payment in it says nothing about the outcome.
      return done({ ok: false, kind: 'unknown', reason: 'server' }, 'bad-body');
    const value: TossPayment = {
      paymentKey: p.paymentKey,
      orderId: p.orderId as string,
      status: p.status,
      totalAmount: p.totalAmount,
      balanceAmount: p.balanceAmount as number,
      method: p.method ?? null,
      approvedAt: p.approvedAt ?? null,
      receipt: p.receipt ?? null,
      cancels: p.cancels ?? null,
    };
    return done({ ok: true, value }, value.status);
  }
}
