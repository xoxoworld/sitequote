import { ForbiddenException } from '@nestjs/common';
import { DEMO_EMAILS, DEMO_REFUSED } from '@sitequote/shared';
import type { Principal } from '../auth/principal.js';
import type { Role } from '../generated/prisma/enums.js';

/**
 * The demo company. Its id is fixed, so "is this the demo?" needs no column, and the daily
 * reset can name exactly what it may delete.
 */
export const DEMO_TENANT_ID = 'd0000000-0000-4000-8000-000000000001';
export const DEMO_COMPANY_NAME = '자연건축';

/** Fixed as well, so visitors stay signed in across a reset. */
export const DEMO_USER_IDS: Record<Role, string> = {
  owner: 'd0000000-0000-4000-8000-000000000011',
  manager: 'd0000000-0000-4000-8000-000000000012',
  estimator: 'd0000000-0000-4000-8000-000000000013',
};

export function isDemo(tenantId: string): boolean {
  return tenantId === DEMO_TENANT_ID;
}

/** For actions that would lock other visitors out of the shared accounts. */
export function refuseInDemo(actor: Principal): void {
  if (isDemo(actor.tenantId)) throw new ForbiddenException(DEMO_REFUSED);
}

const PUBLIC_EMAILS = new Set(Object.values(DEMO_EMAILS));

/** A demo account's email: everyone knows the password, so guessing it is nothing to slow down. */
export const isDemoEmail = (email: string) => PUBLIC_EMAILS.has(email);
