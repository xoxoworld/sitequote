import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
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

  /**
   * Locks the actor's and the target's rows (in id order, so two changes cannot deadlock),
   * then re-checks under the lock: the guard read the actor's role before another request
   * could change it. A change that would leave the company without an owner is refused.
   */
  async changeRole(actor: Principal, id: string, role: Role) {
    if (id === actor.id) throw new ConflictException('You cannot change your own role');
    return this.tenantDb.for(actor.tenantId).$transaction(async (tx) => {
      const ids = [actor.id, id].sort();
      const locked = await tx.$queryRaw<{ id: string; role: Role }[]>`
        SELECT id, role FROM users
        WHERE tenant_id = ${actor.tenantId}::uuid AND id IN (${ids[0]}::uuid, ${ids[1]}::uuid)
        ORDER BY id FOR UPDATE`;
      const target = locked.find((u) => u.id === id);
      if (!target) throw new NotFoundException();
      if (locked.find((u) => u.id === actor.id)?.role !== 'owner') throw new ForbiddenException();

      const updated = await tx.user.update({ where: { id }, data: { role }, select: memberFields });
      if ((await tx.user.count({ where: { role: 'owner' } })) === 0) {
        throw new ConflictException('A company needs at least one owner');
      }
      await this.audit.record(tx, actor, 'member.role_changed', id, { from: target.role, to: role });
      return updated;
    });
  }
}
