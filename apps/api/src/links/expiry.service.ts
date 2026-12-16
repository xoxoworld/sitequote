import { ConflictException, Injectable } from '@nestjs/common';
import { OutboxService } from '../outbox/outbox.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { NotificationBus } from '../notifications/notification-bus.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CLOSE_AFTER_DAYS } from '../progress/progress-views.js';
import { addDays, seoulDate } from '../quotes/quote-number.js';
import { isoDate } from '../quotes/quote-views.js';
import { QuotesService } from '../quotes/quotes.service.js';
import { TenantDb } from '../tenancy/tenant-db.js';

/** Days before the end of validity that the customer is reminded (spec §4.5). */
export const REMIND_DAYS_BEFORE = 3;

type Due = { id: string; tenant_id: string };

/**
 * Validity is a Seoul date and counts the whole day: a version valid until 01-10 expires on
 * 01-11. The sweeps read ids across companies (infrastructure); each change is then made
 * through the company's own scoped client.
 */
@Injectable()
export class ExpiryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantDb: TenantDb,
    private readonly quotes: QuotesService,
    private readonly outbox: OutboxService,
    private readonly notifications: NotificationsService,
    private readonly bus: NotificationBus,
  ) {}

  /** Expires every sent version whose validity has passed; returns how many. */
  async expireDue(now: Date): Promise<number> {
    const due = await this.prisma.$queryRaw<Due[]>`
      SELECT id, tenant_id FROM quote_versions
      WHERE status = 'sent' AND valid_until < ${seoulDate(now)}::date`;
    let expired = 0;
    for (const v of due) {
      if (await this.expireOne(v.tenant_id, v.id, now)) expired += 1;
    }
    return expired;
  }

  /**
   * Closes the customer link of every version completed 90 days ago or more (spec stage 6);
   * a closure is permanent. Returns how many closed.
   */
  async closeDue(now: Date): Promise<number> {
    const cutoff = new Date(now.getTime() - CLOSE_AFTER_DAYS * 86_400_000);
    const due = await this.prisma.$queryRaw<Due[]>`
      SELECT id, tenant_id FROM quote_versions
      WHERE progress_closed_at IS NULL AND progress_completed_at <= ${cutoff}`;
    let closed = 0;
    for (const v of due) {
      const { count } = await this.tenantDb
        .for(v.tenant_id)
        .quoteVersion.updateMany({
          where: {
            id: v.id,
            progressClosedAt: null,
            progressCompletedAt: { lte: cutoff },
          },
          data: { progressClosedAt: now },
        });
      closed += count;
    }
    return closed;
  }

  /**
   * Expires one version if it is still sent and past validity. False when there was nothing to
   * do, including when someone decided in the meantime.
   */
  async expireOne(
    tenantId: string,
    versionId: string,
    now: Date,
  ): Promise<boolean> {
    try {
      return await this.tenantDb.for(tenantId).$transaction(async (tx) => {
        const version = await tx.quoteVersion.findFirst({
          where: { id: versionId },
        });
        if (
          version?.status !== 'sent' ||
          isoDate(version.validUntil) >= seoulDate(now)
        )
          return false;
        await this.quotes.applyTransition(
          tx,
          { id: null, tenantId },
          version,
          'expire',
          { selfApproved: false },
        );
        return true;
      });
    } catch (err) {
      if (err instanceof ConflictException) return false;
      throw err;
    }
  }

  /**
   * Writes the reminder email once for sent versions ending in three days (with an email), and
   * the authors' notifications for all of them.
   */
  async remindDue(now: Date): Promise<number> {
    const target = addDays(seoulDate(now), REMIND_DAYS_BEFORE);
    const due = await this.prisma.$queryRaw<Due[]>`
      SELECT v.id, v.tenant_id FROM quote_versions v
      JOIN quotes q ON q.tenant_id = v.tenant_id AND q.id = v.quote_id
      JOIN quote_requests r ON r.tenant_id = q.tenant_id AND r.id = q.request_id
      WHERE v.status = 'sent' AND v.valid_until = ${target}::date
        AND r.customer_email IS NOT NULL`;
    for (const v of due) {
      await this.tenantDb.for(v.tenant_id).$transaction((tx) =>
        this.outbox.add(tx, {
          tenantId: v.tenant_id,
          kind: 'expiry_reminder',
          versionId: v.id,
          dedupeKey: 'once',
          payload: {},
        }),
      );
    }
    if (due.length > 0) this.outbox.kick();
    await this.remindAuthors(target);
    return due.length;
  }

  /** Staff side of the reminder: every author of a sent version ending in three days. */
  private async remindAuthors(target: string): Promise<void> {
    const due = await this.prisma.$queryRaw<
      { id: string; tenant_id: string; author_id: string; quote_id: string }[]
    >`
      SELECT id, tenant_id, author_id, quote_id FROM quote_versions
      WHERE status = 'sent' AND valid_until = ${target}::date`;
    for (const v of due) {
      const userIds = await this.tenantDb.for(v.tenant_id).$transaction((tx) =>
        this.notifications.recordExpiringSoon(tx, {
          tenantId: v.tenant_id,
          versionId: v.id,
          authorId: v.author_id,
        }),
      );
      this.bus.publish({ userIds, quoteId: v.quote_id });
    }
  }
}
