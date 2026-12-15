import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PublicNotice, PublicQuoteView } from '@sitequote/shared';
import { PrismaService } from '../prisma/prisma.service.js';
import { seoulDate } from '../quotes/quote-number.js';
import type { CustomerAction } from '../quotes/quote-state.js';
import { isoDate, itemView, won } from '../quotes/quote-views.js';
import { QuotesService } from '../quotes/quotes.service.js';
import { TenantDb, type TenantTx } from '../tenancy/tenant-db.js';
import { hashLinkToken, looksLikeLinkToken } from './link-token.js';

const CUSTOMER_ACTIONS: CustomerAction[] = [
  'accept',
  'request_changes',
  'decline',
];

type Resolved = { tenantId: string; linkId: string; versionId: string };
export type DecisionMeta = { clientIp: string; userAgent?: string };

/** The customer's side of a link: no sign-in, the token is the only key. */
@Injectable()
export class PublicLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantDb: TenantDb,
    private readonly quotes: QuotesService,
  ) {}

  /**
   * The one lookup that crosses companies: token hash → link. Everything after it is scoped to
   * the link's company. A malformed, unknown or revoked token answers the same 404.
   */
  async resolve(token: string): Promise<Resolved> {
    if (!looksLikeLinkToken(token)) throw new NotFoundException();
    const link = await this.prisma.customerLink.findUnique({
      where: { tokenHash: hashLinkToken(token) },
      select: { id: true, tenantId: true, versionId: true, revokedAt: true },
    });
    if (!link || link.revokedAt) throw new NotFoundException();
    return {
      tenantId: link.tenantId,
      linkId: link.id,
      versionId: link.versionId,
    };
  }

  async view(token: string): Promise<PublicQuoteView<Date>> {
    const link = await this.resolve(token);
    await this.expireIfOverdue(link);
    return this.read(link);
  }

  /**
   * Accept, request changes or decline, once. The same decision again (a double click, a retry)
   * answers with the current view; a different one after a decision is 409.
   */
  async decide(
    token: string,
    action: CustomerAction,
    reason: string | undefined,
    meta: DecisionMeta,
  ): Promise<PublicQuoteView<Date>> {
    const link = await this.resolve(token);
    await this.expireIfOverdue(link);
    const db = this.tenantDb.for(link.tenantId);
    try {
      await db.$transaction(async (tx) => {
        const version = await tx.quoteVersion.findFirstOrThrow({
          where: { id: link.versionId },
        });
        if (await this.alreadyDecided(tx, link.versionId, action)) return;
        await this.quotes.applyTransition(
          tx,
          { id: null, tenantId: link.tenantId },
          version,
          action,
          {
            reason,
            selfApproved: false,
            clientIp: meta.clientIp,
            userAgent: meta.userAgent?.slice(0, 300),
          },
        );
        if (action === 'accept') await this.snapshot(tx, link);
      });
    } catch (err) {
      // Lost a race to the same decision: that decision stands, so answer as if it were ours.
      const repeat =
        err instanceof ConflictException &&
        (await this.alreadyDecided(db, link.versionId, action));
      if (!repeat) throw err;
    }
    return this.read(link);
  }

  /** Whether the version's last change was this customer decision. */
  private async alreadyDecided(
    db: Pick<TenantTx, 'quoteTransition'>,
    versionId: string,
    action: CustomerAction,
  ): Promise<boolean> {
    const last = await db.quoteTransition.findFirst({
      where: { versionId },
      orderBy: { createdAt: 'desc' },
      select: { action: true },
    });
    return last?.action === action;
  }

  /**
   * A sent version whose validity passed while the server slept is expired now, before anyone
   * reads or decides on it. Losing that race (someone decided first) is fine.
   */
  private async expireIfOverdue(link: Resolved): Promise<void> {
    const db = this.tenantDb.for(link.tenantId);
    try {
      await db.$transaction(async (tx) => {
        const version = await tx.quoteVersion.findFirstOrThrow({
          where: { id: link.versionId },
        });
        if (
          version.status !== 'sent' ||
          isoDate(version.validUntil) >= seoulDate(new Date())
        )
          return;
        await this.quotes.applyTransition(
          tx,
          { id: null, tenantId: link.tenantId },
          version,
          'expire',
          { selfApproved: false },
        );
      });
    } catch (err) {
      if (!(err instanceof ConflictException)) throw err;
    }
  }

  /** Freezes what the customer accepted, in the acceptance's transaction. */
  private async snapshot(tx: TenantTx, link: Resolved): Promise<void> {
    const version = await tx.quoteVersion.findFirstOrThrow({
      where: { id: link.versionId },
      include: {
        items: { orderBy: { position: 'asc' } },
        quote: { include: { request: true } },
      },
    });
    const company = await this.companyName(link.tenantId);
    const r = version.quote.request;
    await tx.quoteSnapshot.create({
      data: {
        tenantId: link.tenantId,
        versionId: version.id,
        data: {
          quoteNumber: version.quote.number,
          versionNo: version.versionNo,
          companyName: company,
          customer: {
            name: r.customerName,
            phone: r.customerPhone,
            email: r.customerEmail,
          },
          region: r.region,
          category: r.category,
          validUntil: isoDate(version.validUntil),
          items: version.items.map(itemView),
          subtotal: won(version.subtotal),
          vat: won(version.vat),
          total: won(version.total),
          acceptedAt: new Date().toISOString(),
        },
      },
    });
  }

  private async read(link: Resolved): Promise<PublicQuoteView<Date>> {
    const db = this.tenantDb.for(link.tenantId);
    const version = await db.quoteVersion.findFirstOrThrow({
      where: { id: link.versionId },
      include: {
        items: { orderBy: { position: 'asc' } },
        quote: {
          select: {
            number: true,
            request: { select: { customerName: true } },
            versions: { select: { versionNo: true } },
          },
        },
        transitions: {
          where: { action: { in: CUSTOMER_ACTIONS } },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { createdAt: true },
        },
      },
    });
    const newer = version.quote.versions.some(
      (v) => v.versionNo > version.versionNo,
    );
    const notice: PublicNotice | null = newer
      ? 'newer_version'
      : version.status === 'expired'
        ? 'expired'
        : version.status === 'declined'
          ? 'declined'
          : null;
    return {
      quoteNumber: version.quote.number,
      versionNo: version.versionNo,
      companyName: await this.companyName(link.tenantId),
      customerName: version.quote.request.customerName,
      validUntil: isoDate(version.validUntil),
      items: version.items.map(itemView),
      subtotal: won(version.subtotal),
      vat: won(version.vat),
      total: won(version.total),
      status: version.status,
      notice,
      decidedAt: version.transitions[0]?.createdAt ?? null,
    };
  }

  /** Companies are not tenant-scoped rows; the id comes from the link. */
  private async companyName(tenantId: string): Promise<string> {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({
      where: { id: tenantId },
      select: { name: true },
    });
    return tenant.name;
  }
}
