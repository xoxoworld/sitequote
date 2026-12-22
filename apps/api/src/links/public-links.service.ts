import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PublicNotice, PublicQuoteView } from '@sitequote/shared';
import {
  DocumentsService,
  pdfState,
  type PdfFile,
} from '../documents/documents.service.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { NotificationBus } from '../notifications/notification-bus.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TossClient } from '../payments/toss.client.js';
import { ChangesService } from '../changes/changes.service.js';
import { BillingClient } from '../billing/billing.client.js';
import { publicBilling } from '../billing/billing-views.js';
import { publicDeposit } from '../payments/payment-views.js';
import { PhotosService } from '../progress/photos.service.js';
import { closesAt } from '../progress/progress-views.js';
import { StepsService } from '../progress/steps.service.js';
import type { CustomerAction } from '../quotes/quote-state.js';
import { isoDate, itemView, won } from '../quotes/quote-views.js';
import { QuotesService } from '../quotes/quotes.service.js';
import { TenantDb, type TenantTx } from '../tenancy/tenant-db.js';
import { ExpiryService } from './expiry.service.js';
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
    private readonly expiry: ExpiryService,
    private readonly outbox: OutboxService,
    private readonly documents: DocumentsService,
    private readonly bus: NotificationBus,
    private readonly steps: StepsService,
    private readonly photos: PhotosService,
    private readonly toss: TossClient,
    private readonly billing: BillingClient,
    private readonly changes: ChangesService,
  ) {}

  /**
   * The one lookup that crosses companies: token hash → link. Everything after it is scoped to
   * the link's company. A malformed, unknown or revoked token answers the same 404.
   */
  async resolve(token: string): Promise<Resolved> {
    if (!looksLikeLinkToken(token)) throw new NotFoundException();
    const link = await this.prisma.customerLink.findUnique({
      where: { tokenHash: hashLinkToken(token) },
      select: {
        id: true,
        tenantId: true,
        versionId: true,
        revokedAt: true,
        version: {
          select: { progressCompletedAt: true, progressClosedAt: true },
        },
      },
    });
    if (!link || link.revokedAt) throw new NotFoundException();
    await this.closeIfOverdue(link);
    return {
      tenantId: link.tenantId,
      linkId: link.id,
      versionId: link.versionId,
    };
  }

  async view(token: string): Promise<PublicQuoteView<Date>> {
    const link = await this.resolve(token);
    await this.expireIfOverdue(link);
    const view = await this.read(link);
    return { ...view, billing: await this.billingFor(link, view) };
  }

  /**
   * Asked after the page's own reads, so a sleeping billing (up to the 5 s read limit) holds no
   * database connection. Any failure leaves the rest of the page as it is.
   */
  private async billingFor(
    link: Resolved,
    view: PublicQuoteView<Date>,
  ): Promise<PublicQuoteView<Date>['billing']> {
    if (!view.contract || !this.billing.enabled) return null;
    const res = await this.billing.listClaims(link.tenantId, link.versionId);
    return res.ok
      ? publicBilling(res.value, {
          contractTotal: BigInt(view.contract.currentTotal),
        })
      : null;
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
      const pushed = await db.$transaction(async (tx) => {
        const version = await tx.quoteVersion.findFirstOrThrow({
          where: { id: link.versionId },
        });
        if (await this.alreadyDecided(tx, link.versionId, action)) return null;
        const userIds = await this.quotes.applyTransition(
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
        if (action === 'accept') {
          // The contract starts as the quote. Written again here so a version an older server saved
          // during a deploy (without contract_*) cannot become a contract of 0 won.
          await tx.quoteVersion.update({
            where: { id: version.id },
            data: {
              contractSupply: version.subtotal,
              contractVat: version.vat,
              contractTotal: version.total,
            },
          });
          await this.snapshot(tx, link);
          await this.steps.createForAcceptance(
            tx,
            link.tenantId,
            link.versionId,
          );
          // The PDF is rendered by the queue (spec §4.6), written with the acceptance.
          await this.outbox.add(tx, {
            tenantId: link.tenantId,
            kind: 'quote_pdf',
            versionId: link.versionId,
            dedupeKey: 'once',
            payload: {},
          });
        }
        return { userIds, quoteId: version.quoteId };
      });
      if (pushed) this.bus.publish(pushed);
      if (action === 'accept') this.outbox.kick();
    } catch (err) {
      // Lost a race to the same decision: that decision stands, so answer as if it were ours.
      const repeat =
        err instanceof ConflictException &&
        (await this.alreadyDecided(db, link.versionId, action));
      if (!repeat) throw err;
    }
    return this.read(link);
  }

  /** Accepts or declines the contract change the customer was sent (stage 11). */
  async decideChange(
    token: string,
    changeNo: number,
    action: 'accept' | 'decline',
    reason: string | undefined,
    meta: DecisionMeta,
  ): Promise<PublicQuoteView<Date>> {
    const link = await this.resolve(token);
    await this.changes.decide(
      link.tenantId,
      link.versionId,
      changeNo,
      action,
      reason,
      { clientIp: meta.clientIp, userAgent: meta.userAgent?.slice(0, 300) },
    );
    return this.read(link);
  }

  /** The accepted quote's PDF through the link; a revoked link is 404 like everywhere else. */
  async pdf(token: string): Promise<PdfFile> {
    const link = await this.resolve(token);
    return this.documents.download(link.tenantId, link.versionId);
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
   * The link closes for good 90 days after the job was last completed (spec stage 6). A closure
   * the sweep has not recorded yet (the server slept) is recorded here; either way the link is
   * 404 from then on, whatever happens to the steps.
   */
  private async closeIfOverdue(link: {
    tenantId: string;
    versionId: string;
    version: {
      progressCompletedAt: Date | null;
      progressClosedAt: Date | null;
    };
  }): Promise<void> {
    if (link.version.progressClosedAt) throw new NotFoundException();
    const closes = closesAt(link.version.progressCompletedAt);
    const now = new Date();
    if (!closes || closes > now) return;
    await this.tenantDb.for(link.tenantId).quoteVersion.updateMany({
      where: { id: link.versionId, progressClosedAt: null },
      data: { progressClosedAt: now },
    });
    throw new NotFoundException();
  }

  /** A ready photo of this link's version, in a customer size (view or thumb). */
  async photo(
    token: string,
    photoId: string,
    size: string,
  ): Promise<{ body: Buffer; contentType: string }> {
    const link = await this.resolve(token);
    if (size !== 'view' && size !== 'thumb') throw new NotFoundException();
    const photo = await this.tenantDb.for(link.tenantId).stepPhoto.findFirst({
      where: { id: photoId, step: { versionId: link.versionId } },
    });
    if (!photo || photo.state !== 'ready') throw new NotFoundException();
    return this.photos.read(photo, size);
  }

  /**
   * A sent version whose validity passed while the server slept is expired now, before anyone
   * reads or decides on it.
   */
  private async expireIfOverdue(link: Resolved): Promise<void> {
    await this.expiry.expireOne(link.tenantId, link.versionId, new Date());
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
      pdf: await pdfState(db, version.id),
      progress:
        version.status === 'accepted'
          ? await this.steps.forCustomer(link.tenantId, version)
          : null,
      payment:
        version.status === 'accepted' && this.toss.enabled
          ? await publicDeposit(db, version)
          : null,
      contract:
        version.status === 'accepted'
          ? await this.changes.forCustomer(db, version)
          : null,
      // Filled in by view(); a decision's answer does not wait for billing.
      billing: null,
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
