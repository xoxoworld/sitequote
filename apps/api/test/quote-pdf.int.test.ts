import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { OutboxWorker } from '../src/outbox/outbox.worker.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { createTestApp } from './helpers/app.js';
import { bearer, signUp } from './helpers/auth.js';
import { resetDb } from './helpers/db.js';
import { readyToSend } from './helpers/quotes.js';
import { resetThrottle } from './helpers/throttle.js';

/** Collects a binary response body (supertest leaves PDFs unparsed otherwise). */
const binary = (
  res: request.Response,
  cb: (e: Error | null, b: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

async function boot(env: Record<string, string> = {}) {
  const { app, restoreEnv } = await createTestApp({
    SIGNUP_ENABLED: 'true',
    ...env,
  });
  const prisma = app.get(
    (await import('../src/prisma/prisma.service.js')).PrismaService,
  );
  const worker = app.get(
    (await import('../src/outbox/outbox.worker.js')).OutboxWorker,
  );
  return {
    app,
    restoreEnv,
    prisma,
    worker,
    server: app.getHttpServer() as App,
  };
}

/** A sent version 1 and its link token. */
async function sentQuote(server: App) {
  const company = await readyToSend(server);
  const res = await request(server)
    .post(`/v1/quotes/${company.quoteId}/versions/1/send`)
    .set(bearer(company.manager.accessToken))
    .expect(201);
  const token = /\/q\/([A-Za-z0-9_-]{43})$/.exec(res.body.linkUrl)![1]!;
  return { ...company, token };
}

describe('the quote PDF', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let prisma: PrismaService;
  let worker: OutboxWorker;
  let server: App;

  const pdfRows = () =>
    prisma.outboxMessage.findMany({ where: { kind: 'quote_pdf' } });
  const accept = (token: string) =>
    request(server).post(`/v1/public/links/${token}/accept`).expect(200);
  const staffPdf = (token: string, quoteId: string) =>
    request(server)
      .get(`/v1/quotes/${quoteId}/versions/1/pdf`)
      .set(bearer(token))
      .buffer(true)
      .parse(binary);
  const processAll = async () => {
    for (const row of await pdfRows()) await worker.process(row.id);
  };

  beforeAll(async () => {
    ({ app, restoreEnv, prisma, worker, server } = await boot());
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });
  beforeEach(async () => {
    await resetDb();
    resetThrottle(app);
  });

  it('accept writes one quote_pdf outbox row in the same transaction', async () => {
    const { token } = await sentQuote(server);
    await accept(token);
    const rows = await pdfRows();
    expect(rows).toHaveLength(1);
    const snapshot = await prisma.quoteSnapshot.findFirstOrThrow({
      where: { versionId: rows[0]!.versionId },
    });
    expect(snapshot.pdfKey).toBeNull();
  });

  it('processing it stores the PDF and the views say ready', async () => {
    const { token, quoteId, manager } = await sentQuote(server);
    const before = await request(server)
      .get(`/v1/quotes/${quoteId}/versions/1`)
      .set(bearer(manager.accessToken))
      .expect(200);
    expect(before.body.pdf).toBe('none');
    await accept(token);
    expect(
      (await request(server).get(`/v1/public/links/${token}`)).body.pdf,
    ).toBe('preparing');
    await processAll();
    const staff = await request(server)
      .get(`/v1/quotes/${quoteId}/versions/1`)
      .set(bearer(manager.accessToken));
    expect(staff.body.pdf).toBe('ready');
    expect(
      (await request(server).get(`/v1/public/links/${token}`)).body.pdf,
    ).toBe('ready');
  });

  it('processing twice stores one object and keeps the first pdf_ready_at', async () => {
    const { token } = await sentQuote(server);
    await accept(token);
    const [row] = await pdfRows();
    await worker.process(row!.id);
    const first = await prisma.quoteSnapshot.findFirstOrThrow({
      where: { versionId: row!.versionId },
    });
    // As if the worker died after uploading: the row is not marked, the job runs again.
    await prisma.outboxMessage.update({
      where: { id: row!.id },
      data: { processedAt: null },
    });
    await worker.process(row!.id);
    const second = await prisma.quoteSnapshot.findFirstOrThrow({
      where: { versionId: row!.versionId },
    });
    expect(second.pdfKey).toBe(first.pdfKey);
    expect(second.pdfReadyAt).toEqual(first.pdfReadyAt);
  });

  it('staff download returns the PDF with a Korean filename', async () => {
    const { token, quoteId, estimator } = await sentQuote(server);
    await accept(token);
    await processAll();
    const quote = await prisma.quote.findUniqueOrThrow({
      where: { id: quoteId },
    });
    const res = await staffPdf(estimator.accessToken, quoteId).expect(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="${quote.number}-v1.pdf"; filename*=UTF-8''${quote.number}-1%ED%8C%90.pdf`,
    );
    expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('download before the PDF exists is 409 PDF is being prepared', async () => {
    const { token, quoteId, manager } = await sentQuote(server);
    await accept(token);
    const res = await request(server)
      .get(`/v1/quotes/${quoteId}/versions/1/pdf`)
      .set(bearer(manager.accessToken))
      .expect(409);
    expect(res.body.message).toBe('PDF is being prepared');
    await request(server).get(`/v1/public/links/${token}/pdf`).expect(409);
  });

  it('download of a version that was never accepted is 404', async () => {
    const { token, quoteId, manager } = await sentQuote(server);
    await request(server)
      .get(`/v1/quotes/${quoteId}/versions/1/pdf`)
      .set(bearer(manager.accessToken))
      .expect(404);
    await request(server).get(`/v1/public/links/${token}/pdf`).expect(404);
  });

  it('customer downloads through the link; a withdrawn link is 404', async () => {
    const { token } = await sentQuote(server);
    await accept(token);
    await processAll();
    const res = await request(server)
      .get(`/v1/public/links/${token}/pdf`)
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    await prisma.customerLink.updateMany({ data: { revokedAt: new Date() } });
    await request(server).get(`/v1/public/links/${token}/pdf`).expect(404);
  });

  it("another company's staff gets 404 for the pdf route", async () => {
    const { token, quoteId } = await sentQuote(server);
    await accept(token);
    await processAll();
    const other = await signUp(server, { companyName: '다른회사' });
    await request(server)
      .get(`/v1/quotes/${quoteId}/versions/1/pdf`)
      .set(bearer(other.accessToken))
      .expect(404);
  });

  it('two concurrent accepts write one outbox row', async () => {
    const { token } = await sentQuote(server);
    await Promise.all([accept(token), accept(token)]);
    expect(await pdfRows()).toHaveLength(1);
  });
});

describe('the quote PDF with S3 down', () => {
  let app: INestApplication | undefined;
  let restoreEnv: (() => void) | undefined;

  afterAll(async () => {
    await Promise.race([
      app?.close(),
      new Promise((r) => setTimeout(r, 3_000)),
    ]);
    restoreEnv?.();
  });

  it('the accept succeeds and the job fails for retry', async () => {
    const booted = await boot({ S3_ENDPOINT: 'http://127.0.0.1:1' });
    ({ app, restoreEnv } = booted);
    await resetDb();
    const { token } = await sentQuote(booted.server);
    await request(booted.server)
      .post(`/v1/public/links/${token}/accept`)
      .expect(200);
    const [row] = await booted.prisma.outboxMessage.findMany({
      where: { kind: 'quote_pdf' },
    });
    await expect(booted.worker.process(row!.id)).rejects.toThrow();
    const after = await booted.prisma.outboxMessage.findUniqueOrThrow({
      where: { id: row!.id },
    });
    expect(after.attempts).toBe(1);
    expect(after.processedAt).toBeNull();
    await request(booted.server)
      .get(`/v1/public/links/${token}/pdf`)
      .expect(409);
  }, 30_000);
});
