import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { DEMO_EMAILS, DEMO_PASSWORD, ROLES } from '@sitequote/shared';
import type { App } from 'supertest/types.js';
import {
  DEMO_COMPANY_NAME,
  DEMO_TENANT_ID,
  DEMO_USER_IDS,
} from '../../src/demo/demo.js';
import { signIn } from './auth.js';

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
