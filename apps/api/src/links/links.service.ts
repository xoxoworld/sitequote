import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import type { TenantTx } from '../tenancy/tenant-db.js';
import { deriveLinkToken, hashLinkToken } from './link-token.js';

/** Issues and revokes customer links. The token leaves the server only in a URL. */
@Injectable()
export class LinksService {
  constructor(private readonly config: ConfigService<Env, true>) {}

  /** A new active link for the version; the partial unique index allows only one. */
  async issue(
    tx: TenantTx,
    tenantId: string,
    actorId: string,
    versionId: string,
  ): Promise<{ linkId: string; linkUrl: string }> {
    const linkId = randomUUID();
    const token = deriveLinkToken(this.secret(), linkId);
    await tx.customerLink.create({
      data: {
        id: linkId,
        tenantId,
        versionId,
        tokenHash: hashLinkToken(token),
        createdById: actorId,
      },
    });
    return { linkId, linkUrl: this.urlFor(token) };
  }

  /** Revokes the version's active link, if any; returns its id. */
  async revokeActive(tx: TenantTx, versionId: string): Promise<string | null> {
    const active = await tx.customerLink.findFirst({
      where: { versionId, revokedAt: null },
      select: { id: true },
    });
    if (!active) return null;
    await tx.customerLink.updateMany({
      where: { id: active.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return active.id;
  }

  urlFor(token: string): string {
    return `${this.config.get('PUBLIC_WEB_URL', { infer: true })}/q/${token}`;
  }

  private secret(): string {
    return this.config.get('LINK_SECRET', { infer: true });
  }
}
