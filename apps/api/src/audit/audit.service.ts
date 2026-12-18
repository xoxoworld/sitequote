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
  | 'integration_key.revoked';

/** Admin actions (spec §6). Takes the caller's client so the entry joins its transaction. */
@Injectable()
export class AuditService {
  async record(
    db: Pick<TenantClient, 'auditLog'>,
    actor: Principal,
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
