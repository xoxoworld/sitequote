import type { INestApplication } from '@nestjs/common';
import type { ExpiryService } from '../src/links/expiry.service.js';
import type { MemoryMailer } from '../src/mail/mailer.js';
import type { OutboxWorker } from '../src/outbox/outbox.worker.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { resetDb } from './helpers/db.js';
import { seedVersion, type SeededVersion } from './helpers/seed.js';

/** Noon in Seoul on 2027-01-10. */
const NOW = new Date('2027-01-10T03:00:00Z');

describe('expiry', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let expiry: ExpiryService;
  let worker: OutboxWorker;
  let mailer: MemoryMailer;

  const status = async (v: SeededVersion) =>
    (
      await prisma.quoteVersion.findUniqueOrThrow({
        where: { id: v.versionId },
      })
    ).status;
  const withLink = async (v: SeededVersion) => {
    await prisma.customerLink.create({
      data: {
        tenantId: v.tenantId,
        versionId: v.versionId,
        tokenHash: `h-${v.versionId}`,
        createdById: v.userId,
      },
    });
    return v;
  };

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp());
    prisma = app.get(
      (await import('../src/prisma/prisma.service.js')).PrismaService,
    );
    expiry = app.get(
      (await import('../src/links/expiry.service.js')).ExpiryService,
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
  });

  it('expireDue expires sent versions past validity in every company and leaves others', async () => {
    const a = await seedVersion(prisma, 'a', {
      status: 'sent',
      validUntil: '2027-01-09',
    });
    const b = await seedVersion(prisma, 'b', {
      status: 'sent',
      validUntil: '2026-12-01',
    });
    const valid = await seedVersion(prisma, 'c', {
      status: 'sent',
      validUntil: '2027-01-20',
    });
    const draft = await seedVersion(prisma, 'd', {
      status: 'draft',
      validUntil: '2027-01-01',
    });
    expect(await expiry.expireDue(NOW)).toBe(2);
    expect(await status(a)).toBe('expired');
    expect(await status(b)).toBe('expired');
    expect(await status(valid)).toBe('sent');
    expect(await status(draft)).toBe('draft');
    const t = await prisma.quoteTransition.findFirstOrThrow({
      where: { versionId: a.versionId },
    });
    expect(t).toMatchObject({
      action: 'expire',
      actorId: null,
      fromStatus: 'sent',
    });
  });

  it('validUntil today is still valid', async () => {
    const v = await seedVersion(prisma, 'a', {
      status: 'sent',
      validUntil: '2027-01-10',
    });
    expect(await expiry.expireDue(NOW)).toBe(0);
    expect(await status(v)).toBe('sent');
  });

  it('a version decided between select and update is skipped, not an error', async () => {
    const v = await seedVersion(prisma, 'a', {
      status: 'sent',
      validUntil: '2027-01-01',
    });
    await prisma.quoteVersion.update({
      where: { id: v.versionId },
      data: { status: 'accepted' },
    });
    await expect(expiry.expireOne(v.tenantId, v.versionId, NOW)).resolves.toBe(
      false,
    );
    expect(await status(v)).toBe('accepted');
  });

  it('remindDue writes one reminder; running twice still one email', async () => {
    const v = await withLink(
      await seedVersion(prisma, 'a', {
        status: 'sent',
        validUntil: '2027-01-13',
      }),
    );
    await seedVersion(prisma, 'b', {
      status: 'sent',
      validUntil: '2027-01-14',
    });
    await expiry.remindDue(NOW);
    await expiry.remindDue(NOW);
    const rows = await prisma.outboxMessage.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'expiry_reminder',
      versionId: v.versionId,
    });
    await worker.process(rows[0]!.id);
    await worker.process(rows[0]!.id);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]!.subject).toContain('유효기간이 3일 남았습니다');
  });

  it('no email on the request: no reminder', async () => {
    await withLink(
      await seedVersion(prisma, 'a', {
        status: 'sent',
        validUntil: '2027-01-13',
        customerEmail: null,
      }),
    );
    await expiry.remindDue(NOW);
    expect(await prisma.outboxMessage.count()).toBe(0);
  });

  it('the staff reminder notifies the author once per version, also without a customer email', async () => {
    const v = await seedVersion(prisma, 'a', {
      status: 'sent',
      validUntil: '2027-01-13',
      customerEmail: null,
    });
    await seedVersion(prisma, 'b', {
      status: 'sent',
      validUntil: '2027-01-14',
    });
    await expiry.remindDue(NOW);
    await expiry.remindDue(NOW);
    const rows = await prisma.notification.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'expiring_soon',
      versionId: v.versionId,
      recipientId: v.userId,
      actorId: null,
    });
  });
});
