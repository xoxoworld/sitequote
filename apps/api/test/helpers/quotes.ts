import request from 'supertest';
import type { App } from 'supertest/types.js';
import { bearer } from './auth.js';
import { addMember, companyWithMember } from './company.js';

export const REQUEST_BODY = {
  customerName: '홍길동',
  customerPhone: '010-1234-5678',
  region: '서울 강남구',
  category: '리모델링',
  description: '욕실 리모델링',
};

export const ITEMS = [
  { name: '철거', unit: '식', quantity: '1', unitPrice: 1_200_000 },
  {
    name: '타일',
    spec: '300×600',
    unit: 'm²',
    quantity: '12.5',
    unitPrice: 45_000,
    note: '자재 포함',
  },
];

export async function createRequest(
  server: App,
  token: string,
  extra: Partial<Record<'customerEmail', string>> = {},
): Promise<string> {
  const res = await request(server)
    .post('/v1/quote-requests')
    .set(bearer(token))
    .send({ ...REQUEST_BODY, ...extra })
    .expect(201);
  return res.body.id;
}

/** A request and its quote; returns the quote id. */
export async function createQuote(
  server: App,
  token: string,
  extra: Partial<Record<'customerEmail', string>> = {},
): Promise<string> {
  const requestId = await createRequest(server, token, extra);
  const res = await request(server)
    .post(`/v1/quote-requests/${requestId}/quote`)
    .set(bearer(token))
    .expect(201);
  return res.body.id;
}

export function inDays(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000 + 9 * 3_600_000);
  return d.toISOString().slice(0, 10);
}

export const saveContent = (
  server: App,
  token: string,
  quoteId: string,
  versionNo: number,
  body: object,
) =>
  request(server)
    .put(`/v1/quotes/${quoteId}/versions/${versionNo}/content`)
    .set(bearer(token))
    .send(body);

/** Owner, manager and estimator; the estimator's version 1 is approved by the manager. */
export async function readyToSend(
  server: App,
  opts: { customerEmail?: string; items?: object[] } = {},
) {
  const { owner, member: manager } = await companyWithMember(server, 'manager');
  const estimator = await addMember(
    server,
    owner.accessToken,
    'estimator',
    `est.${owner.email}`,
  );
  const quoteId = await createQuote(
    server,
    estimator.accessToken,
    opts.customerEmail ? { customerEmail: opts.customerEmail } : {},
  );
  await saveContent(server, estimator.accessToken, quoteId, 1, {
    validUntil: inDays(14),
    items: opts.items ?? ITEMS,
  }).expect(200);
  await request(server)
    .post(`/v1/quotes/${quoteId}/versions/1/submit`)
    .set(bearer(estimator.accessToken))
    .expect(201);
  await request(server)
    .post(`/v1/quotes/${quoteId}/versions/1/approve`)
    .set(bearer(manager.accessToken))
    .expect(201);
  return { owner, manager, estimator, quoteId };
}

/** The manager sends version 1; returns the customer link token too. */
export async function sentQuote(
  server: App,
  opts: { customerEmail?: string; items?: object[] } = {},
) {
  const company = await readyToSend(server, opts);
  const res = await request(server)
    .post(`/v1/quotes/${company.quoteId}/versions/1/send`)
    .set(bearer(company.manager.accessToken))
    .expect(201);
  const token = /\/q\/([A-Za-z0-9_-]{43})$/.exec(res.body.linkUrl)![1]!;
  return { ...company, token };
}

/** A sent quote the customer has accepted: the contract, with its steps. */
export async function acceptedQuote(
  server: App,
  opts: { customerEmail?: string; items?: object[] } = {},
) {
  const company = await sentQuote(server, opts);
  await request(server)
    .post(`/v1/public/links/${company.token}/accept`)
    .expect(200);
  return company;
}
