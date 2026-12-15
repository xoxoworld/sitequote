import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service.js';
import { OUTBOX_QUEUE_TOKEN, type OutboxJob } from './queue.js';

const BATCH = 50;

/**
 * Moves committed outbox rows to the queue. Reads across companies on purpose: this is
 * infrastructure, like refresh tokens. The job id is the row id, so a row queued twice (a crash
 * between queueing and marking) is still one job, and the worker skips rows already processed.
 */
@Injectable()
export class OutboxDispatcher {
  private readonly logger = new Logger('Outbox');
  private running: Promise<void> | null = null;
  private again = false;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(OUTBOX_QUEUE_TOKEN) private readonly queue: Queue<OutboxJob>,
  ) {}

  /** Queues up to one batch of undispatched rows; returns how many. */
  dispatchPending(): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; kind: string }[]>`
        SELECT id, kind::text AS kind FROM outbox_messages
        WHERE dispatched_at IS NULL
        ORDER BY created_at
        LIMIT ${BATCH}
        FOR UPDATE SKIP LOCKED`;
      for (const row of rows) {
        await this.queue.add(
          row.kind,
          { outboxId: row.id },
          {
            jobId: row.id,
            attempts: 5,
            backoff: { type: 'exponential', delay: 60_000 },
            removeOnComplete: 1000,
            removeOnFail: 1000,
          },
        );
      }
      if (rows.length > 0) {
        await tx.$executeRaw`
          UPDATE outbox_messages SET dispatched_at = now()
          WHERE id = ANY(${rows.map((r) => r.id)}::uuid[])`;
      }
      return rows.length;
    });
  }

  /** Runs dispatchPending in the background; calls during a run make it run once more. */
  dispatchSoon(): void {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = (async () => {
      do {
        this.again = false;
        try {
          while ((await this.dispatchPending()) === BATCH);
        } catch (err) {
          this.logger.warn(`dispatch failed: ${(err as Error).message}`);
        }
      } while (this.again);
    })().finally(() => {
      this.running = null;
    });
  }

  /** Waits for a background run (shutdown). */
  async settle(): Promise<void> {
    await this.running;
  }
}
