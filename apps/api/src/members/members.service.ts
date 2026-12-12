import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import type { Role } from '../generated/prisma/enums.js';
import { TenantDb } from '../tenancy/tenant-db.js';

const memberFields = { id: true, email: true, name: true, role: true, createdAt: true } as const;

@Injectable()
export class MembersService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
  ) {}

  list(actor: Principal) {
    return this.tenantDb.for(actor.tenantId).user.findMany({ select: memberFields, orderBy: { createdAt: 'asc' } });
  }

  /** Your own role is fixed, so a company always keeps at least one owner. */
  async changeRole(actor: Principal, id: string, role: Role) {
    if (id === actor.id) throw new ConflictException('You cannot change your own role');
    return this.tenantDb.for(actor.tenantId).$transaction(async (tx) => {
      const current = await tx.user.findUnique({ where: { id }, select: { role: true } });
      if (!current) throw new NotFoundException();
      const updated = await tx.user.update({ where: { id }, data: { role }, select: memberFields });
      await this.audit.record(tx, actor, 'member.role_changed', id, { from: current.role, to: role });
      return updated;
    });
  }
}
