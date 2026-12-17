import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { DEMO_EMAILS, DEMO_PASSWORD, ROLES } from '@sitequote/shared';
import type { App } from 'supertest/types.js';
import {
  DEMO_COMPANY_NAME,
  DEMO_TENANT_ID,
  DEMO_USER_IDS,
} from '../../src/demo/demo.js';
import request from 'supertest';
import { bearer, signIn } from './auth.js';
import { createQuote, inDays, ITEMS, saveContent } from './quotes.js';

/** The demo company and its three users, without any quotes. */
export async function seedDemoCompany(app: INestApplication): Promise<void> {
  const prisma = app.get(
    (await import('../../src/prisma/prisma.service.js')).PrismaService,
  );
  const hasher = app.get(
    (await import('@nestjs/authentication')).PasswordHasher,
    {
      strict: false,
    },
  ) as PasswordHasher;
  const passwordHash = await hasher.hash(DEMO_PASSWORD);
  await prisma.tenant.create({
    data: { id: DEMO_TENANT_ID, name: DEMO_COMPANY_NAME },
  });
  await prisma.user.createMany({
    data: ROLES.map((role) => ({
      id: DEMO_USER_IDS[role],
      tenantId: DEMO_TENANT_ID,
      email: DEMO_EMAILS[role],
      name: role,
      passwordHash,
      role,
    })),
  });
}

/** Access tokens of the three demo accounts. */
export async function demoTokens(server: App) {
  const token = async (role: keyof typeof DEMO_EMAILS) =>
    (await signIn(server, DEMO_EMAILS[role], DEMO_PASSWORD)).accessToken;
  return {
    owner: await token('owner'),
    manager: await token('manager'),
    estimator: await token('estimator'),
  };
}

/** Through the API: a demo quote sent to the customer. */
export async function sentDemoQuote(
  server: App,
  t: Awaited<ReturnType<typeof demoTokens>>,
  request_: { customerEmail?: string } = {},
): Promise<{ quoteId: string; token: string }> {
  const quoteId = await createQuote(server, t.estimator, request_);
  await saveContent(server, t.estimator, quoteId, 1, {
    validUntil: inDays(14),
    items: ITEMS,
  }).expect(200);
  const act = (action: string, token: string) =>
    request(server)
      .post(`/v1/quotes/${quoteId}/versions/1/${action}`)
      .set(bearer(token))
      .expect(201);
  await act('submit', t.estimator);
  await act('approve', t.manager);
  const { body } = await act('send', t.manager);
  return { quoteId, token: String(body.linkUrl).split('/q/')[1]! };
}
