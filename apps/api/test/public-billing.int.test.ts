import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { bearer } from './helpers/auth.js';
import { startBillingApp, type BillingApp } from './helpers/billing.js';
import { acceptedQuote, sentQuote } from './helpers/quotes.js';

describe('billing on the customer link', () => {
  let b: BillingApp;
  beforeAll(async () => {
    b = await startBillingApp();
  });
  afterAll(() => b.close());
  beforeEach(() => b.reset());

  /** An accepted quote with two rounds, the second canceled. */
  async function billed() {
    const q = await acceptedQuote(b.server);
    const [first, second] = await b.prisma.progressStep.findMany({
      where: { version: { quoteId: q.quoteId } },
      orderBy: { position: 'asc' },
    });
    const base = `/v1/quotes/${q.quoteId}/versions/1/billing/claims`;
    const claim = async () =>
      (
        await request(b.server)
          .post(base)
          .set(bearer(q.manager.accessToken))
          .set('idempotency-key', randomUUID())
          .expect(201)
      ).body as { id: string };
    const done = (id: string) =>
      request(b.server)
        .patch(`/v1/progress/steps/${id}`)
        .set(bearer(q.manager.accessToken))
        .send({ status: 'done' })
        .expect(200);
    await done(first!.id);
    await claim();
    await done(second!.id);
    const two = await claim();
    await request(b.server)
      .post(`${base}/${two.id}/cancel`)
      .set(bearer(q.manager.accessToken))
      .send({ reason: '내부 메모' })
      .expect(200);
    return q;
  }

  it('an accepted link shows its rounds without the canceled one or staff fields', async () => {
    const q = await billed();
    const body = (
      await request(b.server).get(`/v1/public/links/${q.token}`).expect(200)
    ).body;
    expect(body.billing.claims).toHaveLength(1);
    expect(body.billing.claims[0]).toMatchObject({
      round: 1,
      status: 'issued',
    });
    expect(JSON.stringify(body.billing)).not.toContain('내부 메모');
    expect(body.billing.claims[0].id).toBeUndefined();
  });

  it('billing asleep: billing is null and the rest of the page is there', async () => {
    const q = await billed();
    b.fake.setDelay(6_000);
    const body = (
      await request(b.server).get(`/v1/public/links/${q.token}`).expect(200)
    ).body;
    expect(body.billing).toBeNull();
    expect(body.progress.steps.length).toBeGreaterThan(0);
  }, 15_000);

  it('before acceptance billing is null and billing is not asked', async () => {
    const q = await sentQuote(b.server);
    const body = (
      await request(b.server).get(`/v1/public/links/${q.token}`).expect(200)
    ).body;
    expect(body.billing).toBeNull();
    expect(b.fake.calls).toHaveLength(0);
  });
});
