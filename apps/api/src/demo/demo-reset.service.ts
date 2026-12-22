import { readFile } from 'node:fs/promises';
import { PasswordHasher } from '@nestjs/authentication';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DEMO_EMAILS, DEMO_PASSWORD, ROLES } from '@sitequote/shared';
import type { Env } from '../config/env.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { Role } from '../generated/prisma/enums.js';
import { BillingClient } from '../billing/billing.client.js';
import { OutboxService } from '../outbox/outbox.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { photoKeys } from '../progress/photos.service.js';
import { StorageService } from '../storage/storage.service.js';
import { DEMO_COMPANY_NAME, DEMO_TENANT_ID, DEMO_USER_IDS } from './demo.js';
import {
  DEMO_SAMPLES,
  demoSeed,
  withNumberOffset,
  type DemoPhoto,
  type DemoSample,
  type DemoSeed,
} from './demo-seed.js';
import { needsReset } from './reset-time.js';
import { formatQuoteNumber } from '../quotes/quote-number.js';

const KEEP_PARTNER_REQUESTS_MS = 7 * 86_400_000;

/** Staff requests, and partner requests older than 7 days. */
function removableRequests(now: Date): Prisma.QuoteRequestWhereInput {
  return {
    OR: [
      { source: 'staff' },
      { createdAt: { lt: new Date(now.getTime() - KEEP_PARTNER_REQUESTS_MS) } },
    ],
  };
}

/** Any fixed number: names the reset among Postgres advisory locks. */
const RESET_LOCK = 8_020_401;
/** Billing's reset takes at most this many version ids at once. */
const BILLING_RESET_BATCH = 500;
/** Younger files may belong to an upload that has not written its row yet. */
const KEEP_FILES_MS = 3_600_000;
const NAMES: Record<Role, string> = {
  owner: '김대표',
  manager: '이팀장',
  estimator: '박견적',
};
const SAMPLE_FILES = {
  original: ['original.jpg', 'image/jpeg'],
  view: ['view.webp', 'image/webp'],
  thumb: ['thumb.webp', 'image/webp'],
} as const;
type SampleSize = keyof typeof SAMPLE_FILES;
const SIZES = Object.keys(SAMPLE_FILES) as SampleSize[];

/**
 * Puts the demo company back to its starting data. Uses the unscoped client: the company row,
 * the quote counters and the reset record are not tenant models. Every statement names the demo
 * company by its fixed id.
 */
@Injectable()
export class DemoResetService {
  private readonly logger = new Logger('DemoReset');

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly outbox: OutboxService,
    private readonly hasher: PasswordHasher,
    private readonly config: ConfigService<Env, true>,
    private readonly billing: BillingClient,
  ) {}

  /**
   * Resets when 04:00 has passed since the last time. False when it has not, or when another
   * instance is doing it. Files go first and rows follow in one transaction, so a failure
   * anywhere leaves yesterday's data in place; files it left behind go with cleanFiles.
   */
  async resetIfDue(now: Date): Promise<boolean> {
    if (!(await this.isDue(this.prisma, now))) return false;
    const passwordHash = await this.hasher.hash(DEMO_PASSWORD);
    const seed = demoSeed(now, this.config.get('LINK_SECRET', { infer: true }));
    await this.uploadSamples(seed.photos);

    const done = await this.prisma.$transaction(
      async (tx) => {
        const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(${RESET_LOCK}) AS locked`;
        if (!lock?.locked || !(await this.isDue(tx, now))) return false;
        const billingResetPending = await this.versionsToClear(tx, now);
        await this.deleteData(tx, now);
        await this.writeAccounts(tx, passwordHash);
        const kept = await this.keptQuoteMax(tx, seed.counter.year);
        await this.writeSeed(tx, withNumberOffset(seed, kept));
        const state = {
          resetAt: now,
          pendingVersionId: seed.pendingVersionId,
          progressVersionId: seed.progressVersionId,
          billingResetPending,
        };
        await tx.demoState.upsert({
          where: { tenantId: DEMO_TENANT_ID },
          create: { tenantId: DEMO_TENANT_ID, ...state },
          update: state,
        });
        return true;
      },
      { maxWait: 10_000, timeout: 20_000 },
    );
    if (done) {
      this.logger.log('demo data reset');
      this.outbox.kick();
      await this.flushBillingReset();
    }
    return done;
  }

  /**
   * Clears billing's claims of the demo versions deleted so far. The demo reset never waits on
   * billing: a failure keeps the list for the next 10-minute check. True when nothing is left to
   * send. Never throws.
   */
  async flushBillingReset(): Promise<boolean> {
    if (!this.billing.enabled) return true;
    try {
      const sent = await this.pendingBillingReset();
      if (sent.length === 0) return true;
      for (let i = 0; i < sent.length; i += BILLING_RESET_BATCH) {
        const res = await this.billing.reset(
          DEMO_TENANT_ID,
          sent.slice(i, i + BILLING_RESET_BATCH),
        );
        if (!res.ok) {
          this.logger.warn(
            `billing reset failed (${res.kind === 'rejected' ? res.code : res.reason}); retrying later`,
          );
          return false;
        }
      }
      // A reset that ran meanwhile may have added ids: keep those.
      const done = new Set(sent);
      const left = (await this.pendingBillingReset()).filter(
        (id) => !done.has(id),
      );
      await this.prisma.demoState.update({
        where: { tenantId: DEMO_TENANT_ID },
        data: { billingResetPending: left },
      });
      return left.length === 0;
    } catch (err) {
      this.logger.warn(`billing reset failed: ${(err as Error).message}`);
      return false;
    }
  }

  private async pendingBillingReset(
    db: Pick<Prisma.TransactionClient, 'demoState'> = this.prisma,
  ): Promise<string[]> {
    const state = await db.demoState.findUnique({
      where: { tenantId: DEMO_TENANT_ID },
      select: { billingResetPending: true },
    });
    const ids = state?.billingResetPending;
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
  }

  /** The pending list plus every version deleteData is about to remove (kept quotes stay billed). */
  private async versionsToClear(
    tx: Prisma.TransactionClient,
    now: Date,
  ): Promise<string[]> {
    // Billing off: there is nothing to clear there, and a list nobody sends only grows.
    if (!this.billing.enabled) return [];
    const doomed = await tx.quoteVersion.findMany({
      where: {
        tenantId: DEMO_TENANT_ID,
        quote: { request: removableRequests(now) },
      },
      select: { id: true },
    });
    return [
      ...new Set([
        ...(await this.pendingBillingReset(tx)),
        ...doomed.map((v) => v.id),
      ]),
    ];
  }

  /** Deletes the demo company's files that no row points to any more. Returns how many. */
  async cleanFiles(now: Date): Promise<number> {
    const where = { tenantId: DEMO_TENANT_ID };
    // Listed before the rows are read: a file that appears meanwhile is not in the list.
    const files = [
      ...(await this.storage.list(
        this.storage.keyFor('photos', DEMO_TENANT_ID, ''),
      )),
      ...(await this.storage.list(
        this.storage.keyFor('pdf', DEMO_TENANT_ID, ''),
      )),
    ];
    const [photos, snapshots] = await Promise.all([
      this.prisma.stepPhoto.findMany({ where, select: { id: true } }),
      this.prisma.quoteSnapshot.findMany({
        where,
        select: { versionId: true },
      }),
    ]);
    const used = new Set([
      ...photos.flatMap((p) =>
        Object.values(photoKeys(this.storage, DEMO_TENANT_ID, p.id)),
      ),
      ...snapshots.map((s) =>
        this.storage.keyFor('pdf', DEMO_TENANT_ID, `${s.versionId}.pdf`),
      ),
    ]);
    const old = files.filter(
      (f) =>
        !used.has(f.key) &&
        now.getTime() - f.lastModified.getTime() > KEEP_FILES_MS,
    );
    for (const f of old) await this.storage.delete(f.key);
    if (old.length > 0) this.logger.log(`removed ${old.length} old demo files`);
    return old.length;
  }

  private async isDue(
    db: Pick<Prisma.TransactionClient, 'demoState'>,
    now: Date,
  ): Promise<boolean> {
    const state = await db.demoState.findUnique({
      where: { tenantId: DEMO_TENANT_ID },
      select: { resetAt: true },
    });
    return needsReset(state?.resetAt ?? null, now);
  }

  private async uploadSamples(photos: DemoPhoto[]): Promise<void> {
    const samples = new Map<DemoSample, Record<SampleSize, Buffer>>();
    for (const name of DEMO_SAMPLES) {
      const [original, view, thumb] = await Promise.all(
        SIZES.map((size) =>
          readFile(
            new URL(
              `../../assets/demo/${name}/${SAMPLE_FILES[size][0]}`,
              import.meta.url,
            ),
          ),
        ),
      );
      samples.set(name, { original: original!, view: view!, thumb: thumb! });
    }
    await Promise.all(
      photos.flatMap((photo) => {
        const keys = photoKeys(this.storage, DEMO_TENANT_ID, photo.id);
        return SIZES.map((size) =>
          this.storage.put(
            keys[size],
            samples.get(photo.sample)![size],
            SAMPLE_FILES[size][1],
          ),
        );
      }),
    );
  }

  /**
   * Everything visitors can make. Deleting a quote takes its versions and all below them.
   * Requests partner sites sent (stage 7) stay with their quotes for 7 days.
   */
  private async deleteData(
    tx: Prisma.TransactionClient,
    now: Date,
  ): Promise<void> {
    const where = { tenantId: DEMO_TENANT_ID };
    const removable = removableRequests(now);
    await tx.notification.deleteMany({ where });
    await tx.quote.deleteMany({ where: { ...where, request: removable } });
    await tx.quoteRequest.deleteMany({ where: { ...where, ...removable } });
    await tx.quoteNumberCounter.deleteMany({ where });
    await tx.invitation.deleteMany({ where });
    await tx.auditLog.deleteMany({ where });
  }

  /** The highest sequence among the demo quotes left after deleteData, in the seed's year. */
  private async keptQuoteMax(
    tx: Prisma.TransactionClient,
    year: number,
  ): Promise<number> {
    const prefix = formatQuoteNumber(year, 0).slice(0, -4);
    const last = await tx.quote.findFirst({
      where: { tenantId: DEMO_TENANT_ID, number: { startsWith: prefix } },
      orderBy: { number: 'desc' },
      select: { number: true },
    });
    return last ? Number(last.number.slice(-4)) : 0;
  }

  /** The company and its accounts keep their ids, so signed-in visitors stay signed in. */
  private async writeAccounts(
    tx: Prisma.TransactionClient,
    passwordHash: string,
  ): Promise<void> {
    await tx.tenant.upsert({
      where: { id: DEMO_TENANT_ID },
      create: { id: DEMO_TENANT_ID, name: DEMO_COMPANY_NAME },
      update: { name: DEMO_COMPANY_NAME },
    });
    for (const role of ROLES) {
      const account = {
        email: DEMO_EMAILS[role],
        name: NAMES[role],
        role,
        passwordHash,
      };
      await tx.user.upsert({
        where: { id: DEMO_USER_IDS[role] },
        create: {
          id: DEMO_USER_IDS[role],
          tenantId: DEMO_TENANT_ID,
          ...account,
        },
        update: account,
      });
    }
  }

  private async writeSeed(
    tx: Prisma.TransactionClient,
    seed: DemoSeed,
  ): Promise<void> {
    await tx.quoteRequest.createMany({ data: seed.requests });
    await tx.quote.createMany({ data: seed.quotes });
    await tx.quoteVersion.createMany({ data: seed.versions });
    await tx.quoteItem.createMany({ data: seed.items });
    await tx.quoteTransition.createMany({ data: seed.transitions });
    await tx.customerLink.createMany({ data: seed.links });
    await tx.quoteSnapshot.createMany({ data: seed.snapshots });
    await tx.progressStep.createMany({ data: seed.steps });
    await tx.contractChange.createMany({ data: seed.changes });
    await tx.contractChangeLine.createMany({ data: seed.changeLines });
    await tx.contractChangeEvent.createMany({ data: seed.changeEvents });
    await tx.stepPhoto.createMany({
      data: seed.photos.map((p) => {
        const keys = photoKeys(this.storage, DEMO_TENANT_ID, p.id);
        return {
          id: p.id,
          tenantId: DEMO_TENANT_ID,
          stepId: p.stepId,
          state: 'ready' as const,
          contentType: SAMPLE_FILES.original[1],
          originalKey: keys.original,
          viewKey: keys.view,
          thumbKey: keys.thumb,
          createdById: DEMO_USER_IDS.estimator,
          createdAt: p.createdAt,
        };
      }),
    });
    await tx.notification.createMany({ data: seed.notifications });
    await tx.outboxMessage.createMany({ data: seed.outbox });
    await tx.quoteNumberCounter.create({
      data: { tenantId: DEMO_TENANT_ID, ...seed.counter },
    });
  }
}
