import { Injectable } from '@nestjs/common';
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
