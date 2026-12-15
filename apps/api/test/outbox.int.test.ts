import type { INestApplication } from '@nestjs/common';
import type { MemoryMailer } from '../src/mail/mailer.js';
import type { OutboxDispatcher } from '../src/outbox/outbox.dispatcher.js';
import type { OutboxService } from '../src/outbox/outbox.service.js';
import type { OutboxWorker } from '../src/outbox/outbox.worker.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import type { TenantDb } from '../src/tenancy/tenant-db.js';
import { createTestApp } from './helpers/app.js';
import { resetDb } from './helpers/db.js';
import { seedVersion, waitFor, type SeededVersion } from './helpers/seed.js';

describe('outbox', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let tenantDb: TenantDb;
  let outbox: OutboxService;
  let dispatcher: OutboxDispatcher;
  let worker: OutboxWorker;
  let mailer: MemoryMailer;

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp({ WORKER_ENABLED: 'true' }));
    prisma = app.get(
      (await import('../src/prisma/prisma.service.js')).PrismaService,
    );
    tenantDb = app.get((await import('../src/tenancy/tenant-db.js')).TenantDb);
    outbox = app.get(
      (await import('../src/outbox/outbox.service.js')).OutboxService,
    );
    dispatcher = app.get(
      (await import('../src/outbox/outbox.dispatcher.js')).OutboxDispatcher,
    );
    worker = app.get(
      (await import('../src/outbox/outbox.worker.js')).OutboxWorker,
    );
    mailer = app.get((await import('../src/mail/mailer.js')).MAILER);
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });
  beforeEach(async () => {
    await resetDb();
    mailer.sent.length = 0;
    mailer.failNext(0);
  });

  /** A version with an active link, and its link email written to the outbox. */
  async function linkEmailMessage(
    v: SeededVersion,
    opts: { rollback?: boolean } = {},
  ) {
    const link = await prisma.customerLink.create({
      data: {
        tenantId: v.tenantId,
        versionId: v.versionId,
        tokenHash: `h-${v.versionId}`,
        createdById: v.userId,
      },
    });
    await tenantDb
      .for(v.tenantId)
      .$transaction(async (tx) => {
        await outbox.add(tx, {
          tenantId: v.tenantId,
          kind: 'quote_link_email',
          versionId: v.versionId,
          dedupeKey: link.id,
          payload: { linkId: link.id },
        });
        if (opts.rollback) throw new Error('rolled back');
      })
      .catch((err: Error) => {
        if (!opts.rollback) throw err;
      });
    return link;
  }

  it('a committed message is emailed once', async () => {
    const v = await seedVersion(prisma, 'a');
    await linkEmailMessage(v);
    outbox.kick();
    await waitFor(() => mailer.sent.length === 1);
    const [mail] = mailer.sent;
    expect(mail!.to).toBe('customer@example.com');
    expect(mail!.subject).toContain('Q-2027-0001');
    expect(mail!.text).toMatch(/\/q\/[A-Za-z0-9_-]{43}$/);
    await waitFor(
      async () =>
        (await prisma.outboxMessage.findFirstOrThrow()).processedAt !== null,
    );
  });

  it('a rolled-back transaction leaves no message and no email', async () => {
    const v = await seedVersion(prisma, 'a');
    await linkEmailMessage(v, { rollback: true });
    expect(await prisma.outboxMessage.count()).toBe(0);
    expect(await dispatcher.dispatchPending()).toBe(0);
    expect(mailer.sent).toHaveLength(0);
  });

  it('dispatching the same message twice sends one email', async () => {
    const v = await seedVersion(prisma, 'a');
    await linkEmailMessage(v);
    const row = await prisma.outboxMessage.findFirstOrThrow();
    expect(await dispatcher.dispatchPending()).toBe(1);
    expect(await dispatcher.dispatchPending()).toBe(0);
    // The worker runs the one job; running the row again afterwards sends nothing.
    await waitFor(
      async () =>
        (
          await prisma.outboxMessage.findUniqueOrThrow({
            where: { id: row.id },
          })
        ).processedAt !== null,
    );
    await worker.process(row.id);
    expect(mailer.sent).toHaveLength(1);
  });

  it('two failures then success: one email, attempts = 2', async () => {
    const v = await seedVersion(prisma, 'a');
    await linkEmailMessage(v);
    const row = await prisma.outboxMessage.findFirstOrThrow();
    mailer.failNext(2);
    await expect(worker.process(row.id)).rejects.toThrow();
    await expect(worker.process(row.id)).rejects.toThrow();
    await worker.process(row.id);
    expect(mailer.sent).toHaveLength(1);
    const after = await prisma.outboxMessage.findFirstOrThrow();
    expect(after.attempts).toBe(2);
    expect(after.lastError).toContain('Mailer is down');
    expect(after.processedAt).not.toBeNull();
  });

  it('a duplicate dedupeKey is ignored', async () => {
    const v = await seedVersion(prisma, 'a');
    const link = await linkEmailMessage(v);
    await tenantDb.for(v.tenantId).$transaction((tx) =>
      outbox.add(tx, {
        tenantId: v.tenantId,
        kind: 'quote_link_email',
        versionId: v.versionId,
        dedupeKey: link.id,
        payload: { linkId: link.id },
      }),
    );
    expect(await prisma.outboxMessage.count()).toBe(1);
  });

  it('a link revoked before sending is not emailed', async () => {
    const v = await seedVersion(prisma, 'a');
    const link = await linkEmailMessage(v);
    await prisma.customerLink.update({
      where: { id: link.id },
      data: { revokedAt: new Date() },
    });
    const row = await prisma.outboxMessage.findFirstOrThrow();
    await worker.process(row.id);
    expect(mailer.sent).toHaveLength(0);
    expect(
      (await prisma.outboxMessage.findFirstOrThrow()).processedAt,
    ).not.toBeNull();
  });

  describe('dispatcher', () => {
    const pending = (v: SeededVersion, extra: object = {}) =>
      prisma.outboxMessage.create({
        data: {
          tenantId: v.tenantId,
          kind: 'expiry_reminder',
          versionId: v.versionId,
          dedupeKey: 'once',
          payload: {},
          ...extra,
        },
      });
    const queue = async () =>
      app.get<{
        add: (...a: unknown[]) => Promise<unknown>;
        addBulk: (...a: unknown[]) => Promise<unknown>;
      }>((await import('../src/outbox/queue.js')).OUTBOX_QUEUE_TOKEN);
    afterEach(() => vi.restoreAllMocks());

    it('a processed row without dispatched_at is not dispatched again', async () => {
      const v = await seedVersion(prisma, 'a');
      await pending(v, { processedAt: new Date() });
      expect(await dispatcher.dispatchPending()).toBe(0);
    });

    it('a reclaimed row whose job failed for good is queued again', async () => {
      const v = await seedVersion(prisma, 'a');
      const row = await pending(v, {
        dispatchedAt: new Date(Date.now() - 3_600_000),
      });
      const { OUTBOX_QUEUE_TOKEN, QUEUE_CONNECTION } =
        await import('../src/outbox/queue.js');
      const { Queue } = await import('bullmq');
      const q = app.get<InstanceType<typeof Queue>>(OUTBOX_QUEUE_TOKEN);
      // The job ran out of attempts earlier (storage was down longer than the backoff).
      const down = vi
        .spyOn(worker, 'process')
        .mockRejectedValue(new Error('storage down (test)'));
      await q.add(
        'expiry_reminder',
        { outboxId: row.id },
        { jobId: row.id, attempts: 1 },
      );
      await waitFor(async () => (await q.getJob(row.id))?.isFailed() ?? false);
      down.mockRestore();

      expect(await dispatcher.dispatchPending()).toBe(1);
      // The worker gets the row again and finishes it.
      await waitFor(
        async () =>
          (
            await prisma.outboxMessage.findUniqueOrThrow({
              where: { id: row.id },
            })
          ).processedAt !== null,
      );
    });

    it('a row claimed long ago but never processed is dispatched again', async () => {
      const v = await seedVersion(prisma, 'a');
      await pending(v, { dispatchedAt: new Date(Date.now() - 3_600_000) });
      expect(await dispatcher.dispatchPending()).toBe(1);
      expect(await dispatcher.dispatchPending()).toBe(0);
    });

    it('a slow queue still marks the rows dispatched (no transaction timeout)', async () => {
      const v = await seedVersion(prisma, 'a');
      const row = await pending(v);
      const q = await queue();
      for (const method of ['add', 'addBulk'] as const) {
        const original = q[method].bind(q);
        vi.spyOn(q, method).mockImplementation(async (...args: unknown[]) => {
          await new Promise((r) => setTimeout(r, 5_500));
          return original(...args);
        });
      }
      expect(await dispatcher.dispatchPending()).toBe(1);
      const after = await prisma.outboxMessage.findUniqueOrThrow({
        where: { id: row.id },
      });
      expect(after.dispatchedAt).not.toBeNull();
    }, 20_000);

    it('a queue failure releases the rows for the next run', async () => {
      const v = await seedVersion(prisma, 'a');
      await pending(v);
      const q = await queue();
      for (const method of ['add', 'addBulk'] as const) {
        vi.spyOn(q, method).mockRejectedValueOnce(
          new Error('Redis is down (test)'),
        );
      }
      await expect(dispatcher.dispatchPending()).rejects.toThrow(
        /Redis is down/,
      );
      vi.restoreAllMocks();
      expect(await dispatcher.dispatchPending()).toBe(1);
    });
  });
});
