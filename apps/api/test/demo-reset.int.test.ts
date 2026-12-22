import type { INestApplication } from '@nestjs/common';
import { DEMO_EMAILS, DEMO_PASSWORD, ROLES } from '@sitequote/shared';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { DemoResetService } from '../src/demo/demo-reset.service.js';
import { DEMO_TENANT_ID, DEMO_USER_IDS } from '../src/demo/demo.js';
import type { OutboxWorker } from '../src/outbox/outbox.worker.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { photoKeys } from '../src/progress/photos.service.js';
import type { StorageService } from '../src/storage/storage.service.js';
import { createTestApp } from './helpers/app.js';
import {
  confirmPayment,
  openOrder,
  startPaymentsApp,
} from './helpers/payments.js';
import { bearer, signIn } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { keyFor, sendInquiry } from './helpers/integration.js';
import { demoTokens } from './helpers/demo.js';
import { acceptedQuote, createQuote } from './helpers/quotes.js';
import { resetThrottle } from './helpers/throttle.js';
import { startBillingApp } from './helpers/billing.js';

const HOUR = 3_600_000;
const NOW = new Date();
const TOMORROW = new Date(NOW.getTime() + 24 * HOUR);

describe('demo reset', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let storage: StorageService;
  let worker: OutboxWorker;
  let demo: DemoResetService;
  let server: App;

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp({ SIGNUP_ENABLED: 'true' }));
    server = app.getHttpServer();
    prisma = app.get(
      (await import('../src/prisma/prisma.service.js')).PrismaService,
    );
    storage = app.get(
      (await import('../src/storage/storage.service.js')).StorageService,
    );
    worker = app.get(
      (await import('../src/outbox/outbox.worker.js')).OutboxWorker,
    );
    demo = app.get(
      (await import('../src/demo/demo-reset.service.js')).DemoResetService,
    );
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });
  beforeEach(async () => {
    await resetDb();
    resetThrottle(app);
  });
  afterEach(() => vi.restoreAllMocks());

  const quoteIds = async () =>
    (
      await prisma.quote.findMany({
        where: { tenantId: DEMO_TENANT_ID },
        orderBy: { number: 'asc' },
      })
    ).map((q) => q.id);

  it('with billing off, resets keep no versions to clear in billing', async () => {
    await demo.resetIfDue(NOW);
    await demo.resetIfDue(TOMORROW);
    const state = await prisma.demoState.findUniqueOrThrow({
      where: { tenantId: DEMO_TENANT_ID },
    });
    expect(state.billingResetPending).toEqual([]);
  });

  it('the first run makes the company, its three accounts and seven quotes', async () => {
    expect(await demo.resetIfDue(NOW)).toBe(true);
    const company = await prisma.tenant.findUniqueOrThrow({
      where: { id: DEMO_TENANT_ID },
    });
    expect(company.name).toBe('자연건축');
    for (const role of ROLES) {
      const { accessToken } = await signIn(
        server,
        DEMO_EMAILS[role],
        DEMO_PASSWORD,
      );
      const me = await request(server)
        .get('/v1/me')
        .set(bearer(accessToken))
        .expect(200);
      expect(me.body.role).toBe(role);
      const quotes = await request(server)
        .get('/v1/quotes')
        .set(bearer(accessToken))
        .expect(200);
      expect(quotes.body.items).toHaveLength(7);
    }
  });

  it('the contract under way carries one accepted change, and its amounts add up', async () => {
    await demo.resetIfDue(NOW);
    const version = await prisma.quoteVersion.findFirstOrThrow({
      where: {
        tenantId: DEMO_TENANT_ID,
        quote: { request: { customerName: '오세린' } },
      },
      include: {
        steps: true,
        changes: { include: { lines: true, events: true } },
      },
    });
    expect(version.contractRevision).toBe(1);
    const [change, ...others] = version.changes;
    expect(others).toEqual([]);
    expect(change).toMatchObject({ status: 'accepted', baseRevision: 0 });
    expect(change!.decidedAt).not.toBeNull();
    expect(change!.events).toHaveLength(4);
    expect(change!.lines.map((l) => l.amount > 0n).sort()).toEqual([
      false,
      true,
    ]);
    expect(version.contractTotal).toBe(version.total + change!.totalDelta);
    expect(version.contractSupply).toBe(
      version.steps.reduce((sum, s) => sum + s.contractAmount, 0n),
    );
    for (const line of change!.lines) {
      const step = version.steps.find((s) => s.name === line.name)!;
      const before = step.contractAmount - line.amount;
      // What progress had earned before the cut still fits the new amount.
      expect(step.contractAmount).toBeGreaterThanOrEqual(
        (before * BigInt(step.percent)) / 100n,
      );
    }

    await demo.resetIfDue(TOMORROW);
    expect(
      await prisma.contractChange.count({
        where: { tenantId: DEMO_TENANT_ID },
      }),
    ).toBe(1);
  });

  it('a second run on the same day changes nothing', async () => {
    await demo.resetIfDue(NOW);
    const before = await quoteIds();
    expect(await demo.resetIfDue(new Date(NOW.getTime() + 1))).toBe(false);
    expect(await quoteIds()).toEqual(before);
  });

  it('the next day what visitors did is gone, and they stay signed in', async () => {
    await demo.resetIfDue(NOW);
    const t = await demoTokens(server);
    await createQuote(server, t.estimator);
    await prisma.user.update({
      where: { id: DEMO_USER_IDS.estimator },
      data: { name: '바꾼 이름', role: 'manager', passwordHash: 'x' },
    });

    expect(await demo.resetIfDue(TOMORROW)).toBe(true);

    expect(await quoteIds()).toHaveLength(7);
    expect(
      await prisma.quoteRequest.count({ where: { tenantId: DEMO_TENANT_ID } }),
    ).toBe(7);
    const me = await request(server)
      .get('/v1/me')
      .set(bearer(t.estimator))
      .expect(200);
    expect(me.body).toMatchObject({ name: '박견적', role: 'estimator' });
    await signIn(server, DEMO_EMAILS.estimator, DEMO_PASSWORD);
  });

  it("another company's data and files are untouched", async () => {
    const other = await acceptedQuote(server);
    const key = storage.keyFor('photos', 'other-company', 'p', 'original');
    await storage.put(key, Buffer.from('x'), 'image/jpeg');
    const count = async () => [
      await prisma.user.count({ where: { tenantId: { not: DEMO_TENANT_ID } } }),
      await prisma.quoteRequest.count({
        where: { tenantId: { not: DEMO_TENANT_ID } },
      }),
      await prisma.progressStep.count({
        where: { tenantId: { not: DEMO_TENANT_ID } },
      }),
      await prisma.notification.count({
        where: { tenantId: { not: DEMO_TENANT_ID } },
      }),
    ];
    const before = await count();
    await demo.resetIfDue(NOW);
    await demo.resetIfDue(TOMORROW);
    await demo.cleanFiles(TOMORROW);
    expect(await count()).toEqual(before);
    expect(await storage.get(key)).not.toBeNull();
    await request(server)
      .get(`/v1/quotes/${other.quoteId}`)
      .set(bearer(other.owner.accessToken))
      .expect(200);
  });

  it('of two runs at once exactly one resets', async () => {
    const results = await Promise.all([
      demo.resetIfDue(NOW),
      demo.resetIfDue(NOW),
    ]);
    expect(results.sort()).toEqual([false, true]);
    expect(await quoteIds()).toHaveLength(7);
  });

  it("a failure in the middle keeps yesterday's data and tries again later", async () => {
    await demo.resetIfDue(NOW);
    const before = await quoteIds();
    // Someone else holds the owner's address, so writing the accounts back fails, after the deletes.
    await prisma.user.update({
      where: { id: DEMO_USER_IDS.owner },
      data: { email: 'moved@sitequote.example' },
    });
    const other = await prisma.tenant.create({
      data: {
        name: 'Other',
        users: {
          create: {
            email: DEMO_EMAILS.owner,
            name: 'x',
            passwordHash: 'x',
            role: 'owner',
          },
        },
      },
    });

    await expect(demo.resetIfDue(TOMORROW)).rejects.toThrow();
    expect(await quoteIds()).toEqual(before);

    await prisma.tenant.delete({ where: { id: other.id } });
    expect(await demo.resetIfDue(TOMORROW)).toBe(true);
    expect(await quoteIds()).not.toEqual(before);
  });

  it('with storage down the old data stays', async () => {
    await demo.resetIfDue(NOW);
    const before = await quoteIds();
    vi.spyOn(storage, 'put').mockRejectedValue(new Error('storage is down'));
    await expect(demo.resetIfDue(TOMORROW)).rejects.toThrow('storage is down');
    expect(await quoteIds()).toEqual(before);
  });

  it('the sample photos can be opened in every size', async () => {
    await demo.resetIfDue(NOW);
    const t = await demoTokens(server);
    const photos = await prisma.stepPhoto.findMany();
    expect(photos).toHaveLength(4);
    for (const photo of photos)
      for (const [size, type] of [
        ['original', 'image/jpeg'],
        ['view', 'image/webp'],
        ['thumb', 'image/webp'],
      ] as const) {
        const res = await request(server)
          .get(`/v1/progress/photos/${photo.id}/${size}`)
          .set(bearer(t.manager))
          .expect(200);
        expect(res.headers['content-type']).toBe(type);
      }
  });

  const makePdfs = async () => {
    const rows = await prisma.outboxMessage.findMany({
      where: { kind: 'quote_pdf', tenantId: DEMO_TENANT_ID },
    });
    for (const row of rows) await worker.process(row.id);
  };

  it('both contracts get their PDF from the queue', async () => {
    await demo.resetIfDue(NOW);
    await makePdfs();
    const snapshots = await prisma.quoteSnapshot.findMany();
    expect(snapshots).toHaveLength(2);
    for (const s of snapshots)
      expect((await storage.get(s.pdfKey!))!.subarray(0, 5).toString()).toBe(
        '%PDF-',
      );
  });

  it('a quote made after the reset is number 0008', async () => {
    await demo.resetIfDue(NOW);
    const t = await demoTokens(server);
    const id = await createQuote(server, t.estimator);
    const quote = await prisma.quote.findUniqueOrThrow({ where: { id } });
    expect(quote.number).toMatch(/-0008$/);
  });

  describe('partner inquiries', () => {
    const DAY = 24 * HOUR;
    const inquiryWithQuote = async () => {
      const key = await keyFor(app, DEMO_TENANT_ID);
      const requestId = await sendInquiry(server, key);
      const t = await demoTokens(server);
      const res = await request(server)
        .post(`/v1/quote-requests/${requestId}/quote`)
        .set(bearer(t.estimator))
        .expect(201);
      return { requestId, quoteId: res.body.id as string };
    };

    it('stay through the reset for 7 days, with their quotes, and numbers do not collide', async () => {
      await demo.resetIfDue(NOW);
      const kept = await inquiryWithQuote();
      const old = await inquiryWithQuote();
      await prisma.quoteRequest.update({
        where: { id: old.requestId },
        data: { createdAt: new Date(NOW.getTime() - 8 * DAY) },
      });

      expect(await demo.resetIfDue(TOMORROW)).toBe(true);
      const left = await prisma.quoteRequest.findMany({
        where: { tenantId: DEMO_TENANT_ID, source: 'integration' },
      });
      expect(left.map((r) => r.id)).toEqual([kept.requestId]);
      expect(
        await prisma.quote.findUnique({ where: { id: kept.quoteId } }),
      ).not.toBeNull();
      expect(
        await prisma.quote.findUnique({ where: { id: old.quoteId } }),
      ).toBeNull();
      expect(
        await prisma.quoteRequest.count({
          where: { tenantId: DEMO_TENANT_ID, source: 'staff' },
        }),
      ).toBe(7);

      const t = await demoTokens(server);
      const id = await createQuote(server, t.estimator);
      const numbers = (
        await prisma.quote.findMany({ where: { tenantId: DEMO_TENANT_ID } })
      ).map((q) => q.number);
      expect(new Set(numbers).size).toBe(numbers.length);
      expect(
        (await prisma.quote.findUniqueOrThrow({ where: { id } })).number,
      ).toMatch(/-0016$/);
    });

    it('a kept quote holding 0001 of the year pushes the seed numbers after it', async () => {
      await demo.resetIfDue(NOW);
      const kept = await inquiryWithQuote();
      const first = (
        await prisma.quote.findUniqueOrThrow({ where: { id: kept.quoteId } })
      ).number.replace(/-\d{4}$/, '-0001');
      await prisma.notification.deleteMany({
        where: { tenantId: DEMO_TENANT_ID },
      });
      await prisma.quote.deleteMany({
        where: { tenantId: DEMO_TENANT_ID, request: { source: 'staff' } },
      });
      await prisma.quote.update({
        where: { id: kept.quoteId },
        data: { number: first },
      });

      expect(await demo.resetIfDue(TOMORROW)).toBe(true);
      const numbers = (
        await prisma.quote.findMany({
          where: { tenantId: DEMO_TENANT_ID },
          orderBy: { number: 'asc' },
        })
      ).map((q) => q.number.slice(-4));
      expect(numbers).toEqual([
        '0001',
        '0002',
        '0003',
        '0004',
        '0005',
        '0006',
        '0007',
        '0008',
      ]);
    });
  });

  describe('cleanFiles', () => {
    const later = new Date(Date.now() + 2 * HOUR);
    const putPhoto = async (id: string) => {
      const keys = Object.values(photoKeys(storage, DEMO_TENANT_ID, id));
      for (const key of keys)
        await storage.put(key, Buffer.from('x'), 'image/webp');
      return keys;
    };
    const exist = async (keys: string[]) =>
      (await Promise.all(keys.map((k) => storage.get(k)))).map(
        (b) => b !== null,
      );

    it('removes files nothing points to once they are an hour old', async () => {
      await demo.resetIfDue(NOW);
      const photo = await putPhoto(crypto.randomUUID());
      const pdf = storage.keyFor(
        'pdf',
        DEMO_TENANT_ID,
        `${crypto.randomUUID()}.pdf`,
      );
      await storage.put(pdf, Buffer.from('x'), 'application/pdf');

      await demo.cleanFiles(new Date());
      expect(await exist([...photo, pdf])).toEqual([true, true, true, true]);

      await demo.cleanFiles(later);
      expect(await exist([...photo, pdf])).toEqual([
        false,
        false,
        false,
        false,
      ]);
    });

    it('keeps every file in use, also of a photo still being prepared', async () => {
      await demo.resetIfDue(NOW);
      await makePdfs();
      const step = await prisma.progressStep.findFirstOrThrow();
      const id = crypto.randomUUID();
      const keys = await putPhoto(id);
      await prisma.stepPhoto.create({
        data: {
          id,
          tenantId: DEMO_TENANT_ID,
          stepId: step.id,
          contentType: 'image/jpeg',
          originalKey: keys[0]!,
          createdById: DEMO_USER_IDS.estimator,
        },
      });
      await demo.cleanFiles(later);

      expect(await exist(keys)).toEqual([true, true, true]);
      const photos = await prisma.stepPhoto.findMany({
        where: { state: 'ready' },
      });
      const pdfs = await prisma.quoteSnapshot.findMany();
      const used = [
        ...photos.flatMap((p) => [p.originalKey, p.viewKey!, p.thumbKey!]),
        ...pdfs.map((s) => s.pdfKey!),
      ];
      expect(used).toHaveLength(14);
      expect(await exist(used)).toEqual(used.map(() => true));
    });
  });
});

describe('demo reset with payments', () => {
  let t: Awaited<ReturnType<typeof startPaymentsApp>>;
  let demo: DemoResetService;

  beforeAll(async () => {
    t = await startPaymentsApp({ DEMO_ENABLED: 'true' });
    demo = t.app.get(
      (await import('../src/demo/demo-reset.service.js')).DemoResetService,
    );
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  it("clears the demo company's payments and refunds, and the accepted quote is unpaid again", async () => {
    const { server, prisma, fake } = t;
    expect(await demo.resetIfDue(NOW)).toBe(true);
    const link = () =>
      request(server).get('/v1/public/demo/links/progress').expect(200);
    const view = async (token: string) =>
      (await request(server).get(`/v1/public/links/${token}`).expect(200)).body;
    const { token } = (await link()).body as { token: string };
    expect((await view(token)).payment.status).toBe('unpaid');

    const order = (await openOrder(server, token).expect(200)).body as {
      orderId: string;
      amount: number;
    };
    await confirmPayment(server, token, {
      paymentKey: fake.approve(order.orderId, order.amount),
      orderId: order.orderId,
      amount: order.amount,
    }).expect(200);
    expect((await view(token)).payment.status).toBe('paid');
    const { owner } = await demoTokens(server);
    const row = await prisma.payment.findFirstOrThrow({
      select: { version: { select: { quoteId: true, versionNo: true } } },
    });
    await request(server)
      .post(
        `/v1/quotes/${row.version.quoteId}/versions/${row.version.versionNo}/payment/refunds`,
      )
      .set(bearer(owner))
      .set('Idempotency-Key', crypto.randomUUID())
      .send({ amount: 1000, reason: '시연' })
      .expect(201);
    expect(await prisma.payment.count()).toBe(1);
    expect(await prisma.paymentRefund.count()).toBe(1);

    expect(await demo.resetIfDue(TOMORROW)).toBe(true);

    expect(await prisma.payment.count()).toBe(0);
    expect(await prisma.paymentRefund.count()).toBe(0);
    const fresh = (await link()).body as { token: string };
    expect((await view(fresh.token)).payment.status).toBe('unpaid');
  });
});

describe('demo reset with billing', () => {
  let t: Awaited<ReturnType<typeof startBillingApp>>;
  let demo: DemoResetService;

  beforeAll(async () => {
    t = await startBillingApp({ DEMO_ENABLED: 'true' });
    demo = t.app.get(
      (await import('../src/demo/demo-reset.service.js')).DemoResetService,
    );
  });
  afterAll(() => t.close());
  beforeEach(() => t.reset());

  const pending = async () =>
    (
      await t.prisma.demoState.findUniqueOrThrow({
        where: { tenantId: DEMO_TENANT_ID },
      })
    ).billingResetPending as string[];

  /** The demo's in-progress contract gets one claim round; returns its version id. */
  async function claimOnDemo() {
    const state = await t.prisma.demoState.findUniqueOrThrow({
      where: { tenantId: DEMO_TENANT_ID },
    });
    const version = await t.prisma.quoteVersion.findUniqueOrThrow({
      where: { id: state.progressVersionId },
    });
    const { owner } = await demoTokens(t.server);
    await request(t.server)
      .post(
        `/v1/quotes/${version.quoteId}/versions/${version.versionNo}/billing/claims`,
      )
      .set(bearer(owner))
      .set('Idempotency-Key', crypto.randomUUID())
      .expect(201);
    return version.id;
  }
  const resetCalls = () =>
    t.fake.calls.filter((c) => c.path.endsWith('/reset'));

  it('the next reset sends the deleted versions to billing and clears the list', async () => {
    expect(await demo.resetIfDue(NOW)).toBe(true);
    expect(resetCalls()).toHaveLength(0);
    const versionId = await claimOnDemo();
    const key = await keyFor(t.app, DEMO_TENANT_ID);
    const requestId = await sendInquiry(t.server, key);
    const { estimator } = await demoTokens(t.server);
    const kept = await request(t.server)
      .post(`/v1/quote-requests/${requestId}/quote`)
      .set(bearer(estimator))
      .expect(201);
    const keptVersion = await t.prisma.quoteVersion.findFirstOrThrow({
      where: { quoteId: kept.body.id },
    });

    expect(await demo.resetIfDue(TOMORROW)).toBe(true);
    const [call] = resetCalls();
    expect(call!.path).toBe(`/internal/v1/tenants/${DEMO_TENANT_ID}/reset`);
    expect(call!.body.versionIds).toContain(versionId);
    expect(call!.body.versionIds).not.toContain(keptVersion.id);
    expect(await pending()).toEqual([]);
  });

  it('billing down: the reset still finishes, the list stays, and the next flush clears it', async () => {
    await demo.resetIfDue(NOW);
    const versionId = await claimOnDemo();
    t.fake.failNext(503);
    expect(await demo.resetIfDue(TOMORROW)).toBe(true);
    expect(await pending()).toContain(versionId);
    expect(await demo.flushBillingReset()).toBe(true);
    expect(await pending()).toEqual([]);
    expect(resetCalls().at(-1)!.body.versionIds).toContain(versionId);
  });

  it('a reset while a list is pending adds to it', async () => {
    await demo.resetIfDue(NOW);
    const earlier = crypto.randomUUID();
    await t.prisma.demoState.update({
      where: { tenantId: DEMO_TENANT_ID },
      data: { billingResetPending: [earlier] },
    });
    const versionId = await claimOnDemo();
    t.fake.failNext(503);
    await demo.resetIfDue(TOMORROW);
    expect(await pending()).toEqual(
      expect.arrayContaining([earlier, versionId]),
    );
  });
});
