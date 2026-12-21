import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Env } from '../config/env.js';
import { isDemo } from '../demo/demo.js';
import { DocumentsService } from '../documents/documents.service.js';
import type { OutboxMessage } from '../generated/prisma/client.js';
import { deriveLinkToken } from '../links/link-token.js';
import { MAILER, type Mail, type Mailer } from '../mail/mailer.js';
import {
  contractChangeEmail,
  expiryReminderEmail,
  linkEmail,
  progressCompleteEmail,
} from '../mail/templates.js';
import { renderSizes } from '../progress/image.js';
import { photoKeys } from '../progress/photos.service.js';
import { closesAt } from '../progress/progress-views.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isoDate } from '../quotes/quote-views.js';
import { StorageService } from '../storage/storage.service.js';
import { OutboxDispatcher } from './outbox.dispatcher.js';
import { OUTBOX_QUEUE, QUEUE_CONNECTION, type OutboxJob } from './queue.js';

const POLL_MS = 30_000;

/** Processes outbox jobs inside the API process (WORKER_ENABLED), and polls for missed rows. */
@Injectable()
export class OutboxWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('OutboxWorker');
  private worker: Worker<OutboxJob> | null = null;
  private poll: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatcher: OutboxDispatcher,
    private readonly config: ConfigService<Env, true>,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(QUEUE_CONNECTION) private readonly connection: Redis,
    private readonly documents: DocumentsService,
    private readonly storage: StorageService,
  ) {}

  onModuleInit(): void {
    if (!this.config.get('WORKER_ENABLED', { infer: true })) return;
    this.worker = new Worker<OutboxJob>(
      OUTBOX_QUEUE,
      (job) => this.process(job.data.outboxId),
      {
        connection: this.connection,
        prefix: this.config.get('QUEUE_PREFIX', { infer: true }),
      },
    );
    this.worker.on('failed', (job, err) =>
      this.logger.warn(`job ${job?.id ?? '?'} failed: ${err.message}`),
    );
    this.dispatcher.dispatchSoon();
    this.poll = setInterval(() => this.dispatcher.dispatchSoon(), POLL_MS);
    this.logger.log('outbox worker started');
  }

  async onModuleDestroy(): Promise<void> {
    if (this.poll) clearInterval(this.poll);
    await this.worker?.close();
    await this.dispatcher.settle();
  }

  /**
   * Runs one message: renders the PDF, or sends the email. A processed row is skipped, so a job
   * that runs twice has one result.
   * A failure counts an attempt and rethrows, so the queue retries.
   */
  async process(outboxId: string): Promise<void> {
    const row = await this.prisma.outboxMessage.findUnique({
      where: { id: outboxId },
    });
    if (!row || row.processedAt) return;
    try {
      if (row.kind === 'quote_pdf') {
        await this.documents.generate(row.tenantId, row.versionId);
      } else if (row.kind === 'step_photo') {
        await this.renderPhoto((row.payload as { photoId: string }).photoId);
      } else if (row.kind === 'step_photo_delete') {
        for (const key of (row.payload as { keys: string[] }).keys) {
          await this.storage.delete(key);
        }
      } else if (isDemo(row.tenantId)) {
        // Visitors type any address into the shared demo: nothing leaves, the log names the row.
        this.logger.log(`demo: ${row.kind} ${row.id} not sent`);
      } else {
        const mail = await this.compose(row);
        if (mail) await this.mailer.send(mail);
      }
      await this.prisma.outboxMessage.update({
        where: { id: row.id },
        data: { processedAt: new Date() },
      });
    } catch (err) {
      await this.prisma.outboxMessage.update({
        where: { id: row.id },
        data: {
          attempts: { increment: 1 },
          lastError: String((err as Error).message).slice(0, 500),
        },
      });
      throw err;
    }
  }

  /**
   * Makes a photo's view and thumbnail. A photo deleted meanwhile is done (and anything written
   * for it removed); an image sharp cannot decode is marked failed and not retried; a storage
   * error rethrows, so the queue retries.
   */
  private async renderPhoto(photoId: string): Promise<void> {
    const photo = await this.prisma.stepPhoto.findUnique({
      where: { id: photoId },
    });
    if (!photo) return;
    const original = await this.storage.get(photo.originalKey);
    if (!original) return;
    let sizes: { view: Buffer; thumb: Buffer };
    try {
      sizes = await renderSizes(original);
    } catch (err) {
      this.logger.warn(
        `photo ${photoId} could not be read: ${(err as Error).message}`,
      );
      await this.prisma.stepPhoto.updateMany({
        where: { id: photoId },
        data: { state: 'failed' },
      });
      return;
    }
    const keys = photoKeys(this.storage, photo.tenantId, photoId);
    await this.storage.put(keys.view, sizes.view, 'image/webp');
    await this.storage.put(keys.thumb, sizes.thumb, 'image/webp');
    const { count } = await this.prisma.stepPhoto.updateMany({
      where: { id: photoId },
      data: { state: 'ready', viewKey: keys.view, thumbKey: keys.thumb },
    });
    // Deleted while rendering: its delete job may already have run.
    if (count === 0) {
      await this.storage.delete(keys.view);
      await this.storage.delete(keys.thumb);
    }
  }

  /** The email for a row, or null when there is nothing to send any more. */
  private async compose(row: OutboxMessage): Promise<Mail | null> {
    const include = {
      tenant: { select: { name: true } },
      version: {
        include: { quote: { include: { request: true } } },
      },
    } as const;
    const link =
      row.kind === 'quote_link_email'
        ? await this.prisma.customerLink.findUnique({
            where: { id: (row.payload as { linkId: string }).linkId },
            include,
          })
        : await this.prisma.customerLink.findFirst({
            where: { versionId: row.versionId, revokedAt: null },
            include,
          });
    // A withdrawn link must not reach the customer; a reminder only while the quote is out.
    if (!link || link.revokedAt) return null;
    if (row.kind === 'expiry_reminder' && link.version.status !== 'sent')
      return null;
    if (row.kind === 'progress_complete_email' && link.version.progressClosedAt)
      return null;
    const request = link.version.quote.request;
    if (!request.customerEmail) return null;
    const token = deriveLinkToken(
      this.config.get('LINK_SECRET', { infer: true }),
      link.id,
    );
    const input = {
      companyName: link.tenant.name,
      customerName: request.customerName,
      quoteNumber: link.version.quote.number,
      validUntil: isoDate(link.version.validUntil),
      linkUrl: `${this.config.get('PUBLIC_WEB_URL', { infer: true })}/q/${token}`,
    };
    const rendered =
      row.kind === 'quote_link_email'
        ? linkEmail(input)
        : row.kind === 'contract_change_email'
          ? contractChangeEmail({
              ...input,
              changeNo: Number((row.payload as { changeNo: string }).changeNo),
              title: (row.payload as { title: string }).title,
            })
          : row.kind === 'progress_complete_email'
            ? progressCompleteEmail({
                ...input,
                closesOn: seoulDate(
                  closesAt(
                    link.version.progressCompletedAt ??
                      link.version.progressFirstCompletedAt,
                  )!,
                ),
              })
            : expiryReminderEmail(input);
    return {
      to: request.customerEmail,
      ...rendered,
      idempotencyKey: `outbox-${row.id}`,
    };
  }
}

/** The calendar day in Seoul, YYYY-MM-DD. */
const seoulDate = (d: Date) => isoDate(new Date(d.getTime() + 9 * 3_600_000));
