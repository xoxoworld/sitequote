import { Injectable, NotFoundException } from '@nestjs/common';
import type { NotificationView, Page } from '@sitequote/shared';
import type { Principal } from '../auth/principal.js';
import { afterCursor, decodeCursor, toPage } from '../common/cursor.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import type { QuoteAction } from '../quotes/quote-state.js';
import type { TenantTx } from '../tenancy/tenant-db.js';
import { kindFor, pickRecipients } from './recipients.js';

export type TransitionEvent = {
  tenantId: string;
  versionId: string;
  action: QuoteAction;
  /** Null when the customer or the server acted. */
  actorId: string | null;
};

/** Writes staff notifications in the caller's transaction, so they commit or vanish with it. */
@Injectable()
export class NotificationsService {
  constructor(private readonly tenantDb: TenantDb) {}

  /** My notifications, newest first. */
  async list(
    actor: Principal,
    rawCursor: string | undefined,
    limit: number,
  ): Promise<Page<NotificationView<Date>>> {
    const cursor =
      rawCursor === undefined ? undefined : decodeCursor(rawCursor);
    const rows = await this.tenantDb.for(actor.tenantId).notification.findMany({
      where: { recipientId: actor.id, ...afterCursor(cursor) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        kind: true,
        createdAt: true,
        readAt: true,
        actor: { select: { name: true } },
        version: {
          select: {
            versionNo: true,
            quote: {
              select: {
                id: true,
                number: true,
                request: { select: { customerName: true } },
              },
            },
          },
        },
      },
    });
    const page = toPage(rows, limit);
    return {
      // Request notifications (stage 7) are not listed yet.
      items: page.items.flatMap((n) =>
        n.version
          ? [
              {
                id: n.id,
                kind: n.kind,
                quoteId: n.version.quote.id,
                quoteNumber: n.version.quote.number,
                versionNo: n.version.versionNo,
                customerName: n.version.quote.request.customerName,
                actorName: n.actor?.name ?? null,
                createdAt: n.createdAt,
                readAt: n.readAt,
              },
            ]
          : [],
      ),
      nextCursor: page.nextCursor,
    };
  }

  async unreadCount(actor: Principal): Promise<number> {
    return this.tenantDb
      .for(actor.tenantId)
      .notification.count({ where: { recipientId: actor.id, readAt: null } });
  }

  /** Idempotent: the first read time stays. Someone else's notification is 404. */
  async markRead(actor: Principal, id: string): Promise<void> {
    const db = this.tenantDb.for(actor.tenantId);
    const found = await db.notification.findFirst({
      where: { id, recipientId: actor.id },
      select: { id: true },
    });
    if (!found) throw new NotFoundException('Notification not found');
    await db.notification.updateMany({
      where: { id, recipientId: actor.id, readAt: null },
      data: { readAt: new Date() },
    });
  }

  async markAllRead(actor: Principal): Promise<void> {
    await this.tenantDb.for(actor.tenantId).notification.updateMany({
      where: { recipientId: actor.id, readAt: null },
      data: { readAt: new Date() },
    });
  }

  /** The author's notice three days before validity ends; once per version however often run. */
  async recordExpiringSoon(
    tx: TenantTx,
    e: { tenantId: string; versionId: string; authorId: string },
  ): Promise<string[]> {
    const { count } = await tx.notification.createMany({
      data: [
        {
          tenantId: e.tenantId,
          recipientId: e.authorId,
          kind: 'expiring_soon',
          versionId: e.versionId,
          dedupeKey: `expiring_soon:${e.versionId}`,
        },
      ],
      skipDuplicates: true,
    });
    return count > 0 ? [e.authorId] : [];
  }

  /** The notifications one transition makes (spec §4.5); returns who got one. */
  async recordTransition(tx: TenantTx, e: TransitionEvent): Promise<string[]> {
    const kind = kindFor(e.action);
    if (!kind) return [];
    const version = await tx.quoteVersion.findFirstOrThrow({
      where: { id: e.versionId },
      select: { authorId: true },
    });
    const reviewers =
      kind === 'submitted'
        ? (
            await tx.user.findMany({
              where: { role: { in: ['owner', 'manager'] } },
              select: { id: true },
              orderBy: { createdAt: 'asc' },
            })
          ).map((u) => u.id)
        : [];
    const approverId = kind.startsWith('customer_')
      ? ((
          await tx.quoteTransition.findFirst({
            where: { versionId: e.versionId, action: 'approve' },
            orderBy: { createdAt: 'desc' },
            select: { actorId: true },
          })
        )?.actorId ?? null)
      : null;
    const recipients = pickRecipients({
      action: e.action,
      actorId: e.actorId,
      authorId: version.authorId,
      approverId,
      reviewers,
    });
    if (recipients.length > 0) {
      await tx.notification.createMany({
        data: recipients.map((recipientId) => ({
          tenantId: e.tenantId,
          recipientId,
          kind,
          versionId: e.versionId,
          actorId: e.actorId,
        })),
      });
    }
    return recipients;
  }
}
