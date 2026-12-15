import type { PrismaService } from '../../src/prisma/prisma.service.js';

export type SeededVersion = {
  tenantId: string;
  userId: string;
  requestId: string;
  quoteId: string;
  versionId: string;
};

/** A company with one owner and one version of one quote, written straight to the database. */
export async function seedVersion(
  prisma: PrismaService,
  name: string,
  opts: {
    customerEmail?: string | null;
    status?: 'draft' | 'sent';
    validUntil?: string;
  } = {},
): Promise<SeededVersion> {
  const tenant = await prisma.tenant.create({ data: { name } });
  const user = await prisma.user.create({
    data: {
      tenantId: tenant.id,
      email: `${name}-${tenant.id}@example.com`,
      name,
      passwordHash: 'x',
      role: 'owner',
    },
  });
  const request = await prisma.quoteRequest.create({
    data: {
      tenantId: tenant.id,
      customerName: '홍길동',
      customerPhone: '01012345678',
      customerEmail:
        opts.customerEmail === undefined
          ? 'customer@example.com'
          : opts.customerEmail,
      region: '서울',
      category: '리모델링',
      description: '욕실',
    },
  });
  const quote = await prisma.quote.create({
    data: {
      tenantId: tenant.id,
      requestId: request.id,
      number: 'Q-2027-0001',
      createdById: user.id,
    },
  });
  const version = await prisma.quoteVersion.create({
    data: {
      tenantId: tenant.id,
      quoteId: quote.id,
      versionNo: 1,
      authorId: user.id,
      status: opts.status ?? 'draft',
      validUntil: new Date(`${opts.validUntil ?? '2027-01-31'}T00:00:00Z`),
    },
  });
  return {
    tenantId: tenant.id,
    userId: user.id,
    requestId: request.id,
    quoteId: quote.id,
    versionId: version.id,
  };
}

/** Polls until `check` holds (default 5 s), instead of sleeping a fixed time. */
export async function waitFor(
  check: () => boolean | Promise<boolean>,
  ms = 5000,
): Promise<void> {
  const until = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > until) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
}
