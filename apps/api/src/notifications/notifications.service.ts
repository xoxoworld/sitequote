import { Injectable, NotFoundException } from '@nestjs/common';
import type { NotificationView, Page } from '@sitequote/shared';
import type { Principal } from '../auth/principal.js';
import { afterCursor, decodeCursor, toPage } from '../common/cursor.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import type { QuoteAction } from '../quotes/quote-state.js';
import type { TenantTx } from '../tenancy/tenant-db.js';
import {
  kindFor,
  paymentRecipients,
  pickRecipients,
  changeRecipients,
} from './recipients.js';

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
        request: { select: { id: true, customerName: true } },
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
      items: page.items.map((n) => ({
        id: n.id,
        kind: n.kind,
        quoteId: n.version?.quote.id ?? null,
        quoteNumber: n.version?.quote.number ?? null,
        versionNo: n.version?.versionNo ?? null,
        // A row has a version or a request (a check constraint in SQL).
        requestId: n.request?.id ?? null,
        customerName:
          n.version?.quote.request.customerName ??
          n.request?.customerName ??
          '',
        actorName: n.actor?.name ?? null,
        createdAt: n.createdAt,
        readAt: n.readAt,
      })),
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

  /** Everyone in the company hears of a partner's request (stage 7); returns who got one. */
  async recordRequestReceived(
    tx: TenantTx,
    e: { tenantId: string; requestId: string },
  ): Promise<string[]> {
    const users = await tx.user.findMany({
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    const recipients = users.map((u) => u.id);
    if (recipients.length > 0) {
      await tx.notification.createMany({
        data: recipients.map((recipientId) => ({
          tenantId: e.tenantId,
          recipientId,
          kind: 'request_received' as const,
          requestId: e.requestId,
        })),
      });
    }
    return recipients;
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
      ? await this.approverOf(tx, e.versionId)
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

  /** A deposit paid or refunded (stage 9): the author and the approver, minus the actor. */
  async recordPayment(
    tx: TenantTx,
    e: {
      tenantId: string;
      versionId: string;
      kind: 'payment_completed' | 'payment_refunded';
      actorId: string | null;
    },
  ): Promise<string[]> {
    const version = await tx.quoteVersion.findFirstOrThrow({
      where: { id: e.versionId },
      select: { authorId: true },
    });
    const recipients = paymentRecipients({
      authorId: version.authorId,
      approverId: await this.approverOf(tx, e.versionId),
      actorId: e.actorId,
    });
    if (recipients.length > 0) {
      await tx.notification.createMany({
        data: recipients.map((recipientId) => ({
          tenantId: e.tenantId,
          recipientId,
          kind: e.kind,
          versionId: e.versionId,
          actorId: e.actorId,
        })),
      });
    }
    return recipients;
  }

  /** A contract change moved (stage 11); returns who got a notification. */
  async recordChange(
    tx: TenantTx,
    e: {
      tenantId: string;
      versionId: string;
      authorId: string;
      actorId: string | null;
      kind:
        | 'change_submitted'
        | 'change_approved'
        | 'change_rejected'
        | 'change_accepted'
        | 'change_declined';
    },
  ): Promise<string[]> {
    const reviewers = (
      await tx.user.findMany({
        where: { role: { in: ['owner', 'manager'] } },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      })
    ).map((u) => u.id);
    const recipients = changeRecipients({ ...e, reviewers });
    if (recipients.length > 0) {
      await tx.notification.createMany({
        data: recipients.map((recipientId) => ({
          tenantId: e.tenantId,
          recipientId,
          kind: e.kind,
          versionId: e.versionId,
          actorId: e.actorId,
        })),
      });
    }
    return recipients;
  }

  /** Who last approved the version, or null. */
  private async approverOf(
    tx: TenantTx,
    versionId: string,
  ): Promise<string | null> {
    const approval = await tx.quoteTransition.findFirst({
      where: { versionId, action: 'approve' },
      orderBy: { createdAt: 'desc' },
      select: { actorId: true },
    });
    return approval?.actorId ?? null;
  }
}
