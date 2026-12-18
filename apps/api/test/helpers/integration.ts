import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { generateIntegrationKey } from '../../src/integrations/integration-key.js';
import { bearer } from './auth.js';

export const INQUIRY = {
  name: '홍길동',
  phone: '010-1234-5678',
  category: '주거',
  region: '경기 화성시',
  description: '30평 아파트 욕실 두 곳 리모델링 상담 부탁드립니다.',
};

/** A key for the company, made the way the one-off script makes it. */
export async function keyFor(
  app: INestApplication,
  tenantId: string,
): Promise<string> {
  const prisma = app.get(
    (await import('../../src/prisma/prisma.service.js')).PrismaService,
  );
  const made = generateIntegrationKey();
  await prisma.integrationKey.create({
    data: { tenantId, name: 'jayeon', prefix: made.prefix, hash: made.hash },
  });
  return made.key;
}

/** The signed-in user's company id. */
export async function companyId(server: App, token: string): Promise<string> {
  const me = await request(server).get('/v1/me').set(bearer(token)).expect(200);
  return me.body.company.id as string;
}

/** A partner inquiry, as jayeon sends it; returns the new request's id. */
export async function sendInquiry(
  server: App,
  key: string,
  body: object = INQUIRY,
): Promise<string> {
  const res = await request(server)
    .post('/v1/integrations/inquiries')
    .set(bearer(key))
    .set('Idempotency-Key', crypto.randomUUID())
    .send(body)
    .expect(201);
  return res.body.id as string;
}
