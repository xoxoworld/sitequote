import { Injectable } from '@nestjs/common';
import { DemoLimitsService } from '../demo/demo-limits.service.js';
import { isDemo } from '../demo/demo.js';
import { Prisma } from '../generated/prisma/client.js';
import { NotificationBus } from '../notifications/notification-bus.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import type { InboundInquiryDto } from './inquiries.dto.js';
import { maskInquiry } from './mask.js';

/** Stored when the partner left the field empty: both are required for staff requests. */
export const UNSPECIFIED = '미지정';

export type Received =
  | { kind: 'created' | 'existing'; id: string }
  | { kind: 'limited'; retryAfter: number };

@Injectable()
export class InquiriesService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly demoLimits: DemoLimitsService,
    private readonly notifications: NotificationsService,
    private readonly bus: NotificationBus,
  ) {}

  /**
   * One request per (company, Idempotency-Key). A key seen before answers with its request,
   * whatever the body says now; two deliveries racing on the unique index leave one row.
   */
  async receive(
    tenantId: string,
    externalKey: string,
    dto: InboundInquiryDto,
    now: Date,
  ): Promise<Received> {
    const db = this.tenantDb.for(tenantId);
    const existing = await db.quoteRequest.findFirst({
      where: { externalKey },
      select: { id: true },
    });
    if (existing) return { kind: 'existing', id: existing.id };

    const retryAfter = await this.demoLimits.integrationRetryAfter(
      tenantId,
      now,
    );
    if (retryAfter !== null) return { kind: 'limited', retryAfter };

    const personal = {
      customerName: dto.name,
      customerPhone: dto.phone,
      customerEmail: dto.email ?? null,
      description: dto.description,
    };
    try {
      const { id, userIds } = await db.$transaction(async (tx) => {
        const row = await tx.quoteRequest.create({
          data: {
            tenantId,
            ...(isDemo(tenantId) ? maskInquiry(personal) : personal),
            category: dto.category || UNSPECIFIED,
            region: dto.region || UNSPECIFIED,
            source: 'integration',
            externalKey,
          },
          select: { id: true },
        });
        const userIds = await this.notifications.recordRequestReceived(tx, {
          tenantId,
          requestId: row.id,
        });
        return { id: row.id, userIds };
      });
      this.bus.publish({ userIds, requestId: id });
      return { kind: 'created', id };
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        const winner = await db.quoteRequest.findFirstOrThrow({
          where: { externalKey },
          select: { id: true },
        });
        return { kind: 'existing', id: winner.id };
      }
      throw err;
    }
  }
}
