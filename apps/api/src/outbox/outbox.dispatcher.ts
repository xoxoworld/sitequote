import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service.js';
import { OUTBOX_QUEUE_TOKEN, type OutboxJob } from './queue.js';

const BATCH = 50;
/** Longer than a job's retries take (1+2+4+8 minutes of backoff). */
const RECLAIM_AFTER = '30 minutes';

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

  /**
   * Queues up to one batch of rows; returns how many. Rows are claimed (dispatched_at) in one
   * statement first and queued after, so no database transaction waits on Redis. A row claimed
   * but never processed (a crash between the two, a lost job, or one that used up its attempts)
   * is claimed again after RECLAIM_AFTER; the job id is the row id, so a job still in the queue
   * is not added twice. A
   * queue failure releases the claim for the next run.
   */
  async dispatchPending(): Promise<number> {
    const rows = await this.prisma.$queryRaw<
      { id: string; kind: string; reclaimed: boolean }[]
    >`
      UPDATE outbox_messages o SET dispatched_at = now()
      FROM (
        SELECT id, dispatched_at IS NOT NULL AS reclaimed FROM outbox_messages
        WHERE processed_at IS NULL
          AND (dispatched_at IS NULL OR dispatched_at < now() - ${RECLAIM_AFTER}::interval)
        ORDER BY created_at
        LIMIT ${BATCH}
        FOR UPDATE SKIP LOCKED) c
      WHERE o.id = c.id
      RETURNING o.id, o.kind::text AS kind, c.reclaimed`;
    if (rows.length === 0) return 0;
    try {
      await this.dropFinishedJobs(
        rows.filter((r) => r.reclaimed).map((r) => r.id),
      );
      await this.queue.addBulk(
        rows.map((row) => ({
          name: row.kind,
          data: { outboxId: row.id },
          opts: {
            jobId: row.id,
            attempts: 5,
            backoff: { type: 'exponential', delay: 60_000 },
            removeOnComplete: 1000,
            removeOnFail: 1000,
          },
        })),
      );
    } catch (err) {
      await this.prisma.$executeRaw`
        UPDATE outbox_messages SET dispatched_at = NULL
        WHERE id = ANY(${rows.map((r) => r.id)}::uuid[])`;
      throw err;
    }
    return rows.length;
  }

  /**
   * A reclaimed row whose job already ended (failed after its last attempt, e.g. storage was down
   * longer than the backoff) would never run again: the queue ignores an add with an existing job
   * id. Remove those jobs first; a job still waiting or running is left alone.
   */
  private async dropFinishedJobs(ids: string[]): Promise<void> {
    for (const id of ids) {
      const job = await this.queue.getJob(id);
      if (job && ((await job.isFailed()) || (await job.isCompleted())))
        await job.remove();
    }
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
