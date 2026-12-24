import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Env } from '../config/env.js';
import { QUEUE_CONNECTION } from '../outbox/queue.js';
import { PaymentsReconcileService } from './payments-reconcile.service.js';
import { TossClient } from './toss.client.js';

const QUEUE = 'payments';
export const EVERY_MS = 5 * 60_000;

/** Every 5 minutes: reconcile payments with Toss. Only on the worker, and only with payments on. */
@Injectable()
export class PaymentsScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('PaymentsReconcile');
  private queue: Queue | null = null;
  private worker: Worker | null = null;

  constructor(
    private readonly reconcile: PaymentsReconcileService,
    private readonly toss: TossClient,
    private readonly config: ConfigService<Env, true>,
    @Inject(QUEUE_CONNECTION) private readonly connection: Redis,
  ) {}

  onModuleInit(): void {
    if (
      !this.config.get('WORKER_ENABLED', { infer: true }) ||
      !this.toss.enabled
    )
      return;
    const prefix = this.config.get('QUEUE_PREFIX', { infer: true });
    this.queue = new Queue(QUEUE, { connection: this.connection, prefix });
    // Not awaited, like the expiry sweep: the API must start with Redis down. The fixed id
    // makes every start upsert one schedule.
    this.queue
      .upsertJobScheduler(
        'payments-reconcile',
        { every: EVERY_MS },
        {
          name: 'payments-reconcile',
          // Same limit as the expiry sweep: finished jobs must not pile up in Redis (288 a day).
          opts: { removeOnComplete: 100, removeOnFail: 100 },
        },
      )
      .catch((err: Error) =>
        this.logger.warn(
          `could not schedule the payments reconcile: ${err.message}`,
        ),
      );
    this.worker = new Worker(QUEUE, () => this.reconcile.run(new Date()), {
      connection: this.connection,
      prefix,
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }
}
