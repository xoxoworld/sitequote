import type { ConfigService } from '@nestjs/config';
import type { Env } from '../src/config/env.js';
import { BillingClient } from '../src/billing/billing.client.js';
import { startFakeBilling, type FakeBilling } from './fake-billing.mjs';

const SECRET = 'b'.repeat(32);
const TENANT = '11111111-1111-4111-8111-111111111111';
const VERSION = '22222222-2222-4222-8222-222222222222';
const ACTOR = '33333333-3333-4333-8333-333333333333';
const STEP = '44444444-4444-4444-8444-444444444444';
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const body = (percent = 50) => ({
  tenantId: TENANT,
  versionId: VERSION,
  actorId: ACTOR,
  contract: { supply: 1_000_000, vat: 100_000, total: 1_100_000 },
  depositHeld: 110_000,
  trades: [{ stepId: STEP, name: '철거', amount: 1_000_000, percent }],
});

describe('BillingClient (against the fake)', () => {
  let fake: FakeBilling;
  const clientFor = (url: string, secret = SECRET) =>
    new BillingClient({
      get: (key: string) =>
        ({ BILLING_URL: url, BILLING_HMAC_SECRET: secret })[key],
    } as unknown as ConfigService<Env, true>);

  beforeEach(async () => {
    fake = await startFakeBilling(SECRET);
  });
  afterEach(() => fake.close());

  it('is off without a URL or a secret', () => {
    expect(clientFor(fake.url).enabled).toBe(true);
    expect(clientFor(fake.url, '').enabled).toBe(false);
    expect(clientFor('').enabled).toBe(false);
  });

  it('signed calls pass the fake’s check, with a request id each', async () => {
    const res = await clientFor(fake.url).createClaim(body(), 'k-1');
    expect(res).toMatchObject({
      ok: true,
      status: 201,
      value: { round: 1, supply: 500_000, vat: 50_000, status: 'issued' },
    });
    expect(fake.calls[0]).toMatchObject({
      method: 'POST',
      path: '/internal/v1/claims',
      idempotencyKey: 'k-1',
    });
    expect(fake.calls[0]!.requestId).toMatch(UUID);
    const list = await clientFor(fake.url).listClaims(TENANT, VERSION);
    expect(list).toMatchObject({ ok: true, value: { claims: [{ round: 1 }] } });
  });

  it('a repeat key returns the same claim with 200', async () => {
    const client = clientFor(fake.url);
    const first = await client.createClaim(body(), 'k-1');
    const again = await client.createClaim(body(), 'k-1');
    expect(again).toMatchObject({ ok: true, status: 200 });
    expect(again.ok && first.ok && again.value.id).toBe(
      first.ok && first.value.id,
    );
  });

  it('a 5xx is unavailable/server', async () => {
    fake.failNext(503);
    expect(await clientFor(fake.url).listClaims(TENANT, VERSION)).toEqual({
      ok: false,
      kind: 'unavailable',
      reason: 'server',
    });
  });

  it('a sleeping billing is unavailable/timeout after the read limit', async () => {
    fake.setDelay(6_000);
    expect(await clientFor(fake.url).listClaims(TENANT, VERSION)).toEqual({
      ok: false,
      kind: 'unavailable',
      reason: 'timeout',
    });
  }, 10_000);

  it('a wrong secret is unavailable/auth', async () => {
    expect(
      await clientFor(fake.url, 'x'.repeat(32)).listClaims(TENANT, VERSION),
    ).toEqual({ ok: false, kind: 'unavailable', reason: 'auth' });
  });

  it('nothing_to_claim is rejected with its code', async () => {
    expect(await clientFor(fake.url).createClaim(body(0), 'k-2')).toMatchObject(
      {
        ok: false,
        kind: 'rejected',
        status: 400,
        code: 'nothing_to_claim',
      },
    );
  });

  it('paid, cancel and reset reach their paths', async () => {
    const client = clientFor(fake.url);
    const made = await client.createClaim(body(), 'k-1');
    const id = made.ok ? made.value.id : '';
    expect(await client.cancel(TENANT, id, ACTOR, '금액 오류')).toMatchObject({
      ok: true,
      value: { status: 'canceled', cancelReason: '금액 오류' },
    });
    expect(await client.markPaid(TENANT, id, ACTOR)).toMatchObject({
      ok: false,
      code: 'invalid_state',
    });
    expect(await client.reset(TENANT, [VERSION])).toMatchObject({ ok: true });
    expect(fake.calls.map((c) => c.path).slice(1)).toEqual([
      `/internal/v1/tenants/${TENANT}/claims/${id}/cancel`,
      `/internal/v1/tenants/${TENANT}/claims/${id}/paid`,
      `/internal/v1/tenants/${TENANT}/reset`,
    ]);
  });
});
