import { Injectable } from '@nestjs/common';
import type { InputJsonValue } from '@prisma/client/runtime/client';
import type { Principal } from '../auth/principal.js';
import type { TenantClient } from '../tenancy/tenant-db.js';

export type AuditAction =
  | 'invitation.created'
  | 'invitation.cancelled'
  | 'member.role_changed'
  | 'quote.link_withdrawn'
  | 'progress.step_added'
  | 'integration_key.created'
  | 'integration_key.revoked'
  | 'payment.completed'
  | 'payment.refund_requested'
  | 'payment.refunded'
  | 'payment.refund_failed'
  | 'payment.reconciled'
  | 'contract_change.accepted'
  | 'contract_change.declined'
  | 'billing.claim_created'
  | 'billing.claim_paid'
  | 'billing.claim_canceled';

/** A staff member, or the customer or the server (no staff actor; stage 9 payments). */
export type AuditActor =
  Pick<Principal, 'id' | 'tenantId'> | { id: null; tenantId: string };

/** Admin and payment actions (spec §6, stage 9). Takes the caller's client so the entry joins its transaction. */
@Injectable()
export class AuditService {
  async record(
    db: Pick<TenantClient, 'auditLog'>,
    actor: AuditActor,
    action: AuditAction,
    targetId: string,
    data?: Record<string, unknown>,
  ): Promise<void> {
    await db.auditLog.create({
      data: {
        tenantId: actor.tenantId,
        actorId: actor.id,
        action,
        targetId,
        ...(data === undefined ? {} : { data: data as InputJsonValue }),
      },
    });
  }
}
