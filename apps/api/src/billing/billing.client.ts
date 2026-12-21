import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { Env } from '../config/env.js';
import { signBilling } from './billing-signature.js';

/** A read waits this long; a sleeping free Render instance answers reads once it is up. */
export const READ_TIMEOUT_MS = 5_000;
/**
 * A write may wake billing first (about 30 s on the free plan). Under the web's own 30 s limit
 * for a POST, so staff get the "waking up" message from here rather than a bare timeout.
 */
export const WRITE_TIMEOUT_MS = 25_000;

export type BillingLine = {
  stepId: string;
  tradeName: string;
  tradeAmount: number;
  percent: number;
  cumulativeSupply: number;
  thisSupply: number;
};

export type BillingClaim = {
  id: string;
  round: number;
  status: 'issued' | 'paid' | 'canceled';
  supply: number;
  vat: number;
  gross: number;
  depositDeduction: number;
  amountDue: number;
  finalRound: boolean;
  createdAt: string;
  createdBy: string;
  paidAt: string | null;
  canceledAt: string | null;
  cancelReason: string | null;
  lines: BillingLine[];
};

export type BillingSummary = {
  contractTotal: number;
  claimedGross: number;
  paidAmount: number;
  remainingContract: number;
  depositHeld: number;
  remainingDeposit: number;
};

/** Rounds oldest first. No summary before the version's first claim. */
export type BillingList = {
  summary: BillingSummary | null;
  claims: BillingClaim[];
};

export type BillingCreateBody = {
  tenantId: string;
  versionId: string;
  actorId: string;
  /** revision: accepted contract changes so far (stage 11). */
  contract: { supply: number; vat: number; total: number; revision?: number };
  depositHeld: number;
  trades: { stepId: string; name: string; amount: number; percent: number }[];
};

export type BillingResult<T> =
  | { ok: true; value: T; status: number }
  | {
      ok: false;
      kind: 'rejected';
      status: number;
      code: string;
      message: string;
    }
  | {
      ok: false;
      kind: 'unavailable';
      reason: 'timeout' | 'network' | 'server' | 'auth';
    };

type Check = (json: unknown) => boolean;
const isClaim: Check = (j) =>
  typeof (j as BillingClaim)?.id === 'string' &&
  typeof (j as BillingClaim).amountDue === 'number';
const isList: Check = (j) => Array.isArray((j as BillingList)?.claims);

/**
 * The only code that talks to the billing service. Never throws: billing saying no (a 4xx) is
 * `rejected` with its code; no answer, a 5xx or a body that is not what billing sends is
 * `unavailable`, and so is a 401 (our secret is wrong: a config error, logged as one).
 */
@Injectable()
export class BillingClient {
  private readonly logger = new Logger('Billing');
  private readonly url: string | undefined;
  private readonly secret: string | undefined;

  constructor(config: ConfigService<Env, true>) {
    this.url = config.get('BILLING_URL', { infer: true });
    this.secret = config.get('BILLING_HMAC_SECRET', { infer: true });
  }

  /** Claims are on only with both a URL and a secret. */
  get enabled(): boolean {
    return !!this.url && !!this.secret;
  }

  createClaim(body: BillingCreateBody, idempotencyKey: string) {
    return this.call<BillingClaim>(
      'POST',
      '/internal/v1/claims',
      body,
      isClaim,
      idempotencyKey,
    );
  }

  listClaims(tenantId: string, versionId: string) {
    return this.call<BillingList>(
      'GET',
      `/internal/v1/tenants/${tenantId}/versions/${versionId}/claims`,
      undefined,
      isList,
    );
  }

  markPaid(tenantId: string, claimId: string, actorId: string) {
    return this.call<BillingClaim>(
      'POST',
      `/internal/v1/tenants/${tenantId}/claims/${claimId}/paid`,
      { actorId },
      isClaim,
    );
  }

  cancel(tenantId: string, claimId: string, actorId: string, reason: string) {
    return this.call<BillingClaim>(
      'POST',
      `/internal/v1/tenants/${tenantId}/claims/${claimId}/cancel`,
      { actorId, reason },
      isClaim,
    );
  }

  reset(tenantId: string, versionIds: string[]) {
    return this.call<void>(
      'POST',
      `/internal/v1/tenants/${tenantId}/reset`,
      { versionIds },
      null,
    );
  }

  /** `check` null: success has no body (204). Ids in paths are UUIDs, so no encoding is needed. */
  private async call<T>(
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    check: Check | null,
    idempotencyKey?: string,
  ): Promise<BillingResult<T>> {
    const requestId = randomUUID();
    const started = Date.now();
    const done = <R extends BillingResult<T>>(result: R, detail: string): R => {
      this.logger.log(
        `${method} ${path} ${detail} ${Date.now() - started}ms requestId=${requestId}`,
      );
      return result;
    };
    // One string for the signature and the request: what is signed is what is sent.
    const text = body === undefined ? '' : JSON.stringify(body);
    const ts = Math.floor(Date.now() / 1000);
    let res: Response;
    try {
      res = await fetch(`${this.url}${path}`, {
        method,
        headers: {
          'x-billing-timestamp': String(ts),
          'x-billing-signature': signBilling(
            this.secret ?? '',
            ts,
            method,
            path,
            text,
          ),
          'x-request-id': requestId,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
        },
        ...(body === undefined ? {} : { body: text }),
        signal: AbortSignal.timeout(
          method === 'GET' ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS,
        ),
      });
    } catch (err) {
      const reason =
        err instanceof Error && err.name === 'TimeoutError'
          ? 'timeout'
          : 'network';
      return done({ ok: false, kind: 'unavailable', reason }, reason);
    }
    if (res.status >= 500) {
      await res.body?.cancel().catch(() => undefined);
      return done(
        { ok: false, kind: 'unavailable', reason: 'server' },
        `${res.status}`,
      );
    }
    if (res.status === 401) {
      await res.body?.cancel().catch(() => undefined);
      this.logger.error(
        `${method} ${path}: billing refused our signature (401); check BILLING_HMAC_SECRET requestId=${requestId}`,
      );
      return done({ ok: false, kind: 'unavailable', reason: 'auth' }, '401');
    }
    if (res.ok && check === null) {
      await res.body?.cancel().catch(() => undefined);
      return done(
        { ok: true, value: undefined as T, status: res.status },
        `${res.status}`,
      );
    }
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      return done(
        { ok: false, kind: 'unavailable', reason: 'server' },
        'bad-body',
      );
    }
    if (!res.ok) {
      const e = (json ?? {}) as { code?: unknown; message?: unknown };
      const code = typeof e.code === 'string' ? e.code : 'unknown';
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
    if (check && !check(json))
      return done(
        { ok: false, kind: 'unavailable', reason: 'server' },
        'bad-body',
      );
    return done(
      { ok: true, value: json as T, status: res.status },
      `${res.status}`,
    );
  }
}
