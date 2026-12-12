import request from 'supertest';
import type { App } from 'supertest/types.js';
import { bearer } from './auth.js';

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
): Promise<string> {
  const res = await request(server)
    .post('/v1/quote-requests')
    .set(bearer(token))
    .send(REQUEST_BODY)
    .expect(201);
  return res.body.id;
}

/** A request and its quote; returns the quote id. */
export async function createQuote(server: App, token: string): Promise<string> {
  const requestId = await createRequest(server, token);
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
