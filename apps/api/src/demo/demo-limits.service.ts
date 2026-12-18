import { ForbiddenException, Injectable } from '@nestjs/common';
import { DEMO_LIMIT_REACHED } from '@sitequote/shared';
import type { Principal } from '../auth/principal.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import { isDemo } from './demo.js';
import { lastBoundary } from './reset-time.js';

const DAY_MS = 86_400_000;

/** What visitors may create between two resets, all of them together. */
/// `integration` counts requests partner sites sent, apart from the staff ones (stage 7).
export const DEMO_LIMITS = {
  request: 50,
  photo: 100,
  step: 50,
  integration: 100,
} as const;
export type DemoLimit = keyof typeof DEMO_LIMITS;

@Injectable()
export class DemoLimitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantDb: TenantDb,
  ) {}

  /**
   * 403 once the demo company has used up its day; nothing for other companies. Two requests
   * racing for the last place may both pass: the limit bounds abuse, it is not a quota.
   */
  async assertBelow(actor: Principal, kind: DemoLimit): Promise<void> {
    if (!isDemo(actor.tenantId)) return;
    const state = await this.prisma.demoState.findUnique({
      where: { tenantId: actor.tenantId },
      select: { resetAt: true },
    });
    if (!state) return;
    const used = await this.countSince(actor.tenantId, kind, state.resetAt);
    if (used >= DEMO_LIMITS[kind])
      throw new ForbiddenException(DEMO_LIMIT_REACHED);
  }

  /**
   * For partner requests, which have no signed-in actor: seconds until the next reset when the
   * demo company is at its limit, else null. Other companies are never limited here.
   */
  async integrationRetryAfter(
    tenantId: string,
    now: Date,
  ): Promise<number | null> {
    if (!isDemo(tenantId)) return null;
    const state = await this.prisma.demoState.findUnique({
      where: { tenantId },
      select: { resetAt: true },
    });
    if (!state) return null;
    const used = await this.countSince(tenantId, 'integration', state.resetAt);
    if (used < DEMO_LIMITS.integration) return null;
    const next = lastBoundary(now).getTime() + DAY_MS;
    return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
  }

  private countSince(
    tenantId: string,
    kind: DemoLimit,
    resetAt: Date,
  ): Promise<number> {
    const db = this.tenantDb.for(tenantId);
    const createdAt = { gt: resetAt };
    switch (kind) {
      case 'request':
        return db.quoteRequest.count({ where: { source: 'staff', createdAt } });
      case 'integration':
        return db.quoteRequest.count({
          where: { source: 'integration', createdAt },
        });
      // The job outlives the photo, so deleting a photo does not free a place.
      case 'photo':
        return db.outboxMessage.count({
          where: { kind: 'step_photo', createdAt },
        });
      // Steps made by an acceptance have no such entry.
      case 'step':
        return db.auditLog.count({
          where: { action: 'progress.step_added', createdAt },
        });
    }
  }
}
