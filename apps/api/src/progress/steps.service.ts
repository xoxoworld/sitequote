import { Injectable } from '@nestjs/common';
import type { TenantTx } from '../tenancy/tenant-db.js';
import { groupSteps } from './group-steps.js';

/** Construction steps of accepted versions (spec stage 6). */
@Injectable()
export class StepsService {
  /** The version's starting steps, written in the acceptance's transaction. */
  async createForAcceptance(
    tx: TenantTx,
    tenantId: string,
    versionId: string,
  ): Promise<void> {
    const items = await tx.quoteItem.findMany({
      where: { versionId },
      orderBy: { position: 'asc' },
      select: { name: true },
    });
    const names = groupSteps(items.map((i) => i.name));
    if (names.length === 0) return;
    await tx.progressStep.createMany({
      data: names.map((name, position) => ({
        tenantId,
        versionId,
        position,
        name,
      })),
    });
  }
}
