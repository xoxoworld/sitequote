import { Injectable } from '@nestjs/common';
import type { OutboxKind } from '../generated/prisma/enums.js';
import type { TenantTx } from '../tenancy/tenant-db.js';
import { OutboxDispatcher } from './outbox.dispatcher.js';

export type OutboxInput = {
  /** Must match the transaction's company; the scope refuses any other. */
  tenantId: string;
  kind: OutboxKind;
  versionId: string;
  /** With versionId and kind, names the side effect: a repeat is ignored. */
  dedupeKey: string;
  payload: Record<string, string | string[]>;
};

/** Writes side effects in the caller's transaction, so they commit or vanish with it. */
@Injectable()
export class OutboxService {
  constructor(private readonly dispatcher: OutboxDispatcher) {}

  async add(tx: TenantTx, msg: OutboxInput): Promise<void> {
    await tx.outboxMessage.createMany({
      data: [
        {
          tenantId: msg.tenantId,
          kind: msg.kind,
          versionId: msg.versionId,
          dedupeKey: msg.dedupeKey,
          payload: msg.payload,
        },
      ],
      skipDuplicates: true,
    });
  }

  /** After the transaction commits: hand new messages to the queue now, not at the next poll. */
  kick(): void {
    this.dispatcher.dispatchSoon();
  }
}
