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
import { ExpiryService } from './expiry.service.js';

const QUEUE = 'maintenance';
const EVERY_MS = 10 * 60_000;

/** Every 10 minutes (and once at start): expire overdue links, write due reminders. */
@Injectable()
export class ExpiryScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Expiry');
  private queue: Queue | null = null;
  private worker: Worker | null = null;

  constructor(
    private readonly expiry: ExpiryService,
    private readonly config: ConfigService<Env, true>,
    @Inject(QUEUE_CONNECTION) private readonly connection: Redis,
  ) {}

  onModuleInit(): void {
    if (!this.config.get('WORKER_ENABLED', { infer: true })) return;
    const prefix = this.config.get('QUEUE_PREFIX', { infer: true });
    this.queue = new Queue(QUEUE, { connection: this.connection, prefix });
    // Not awaited: with Redis down this would wait until it is back, and the API (sign-in,
    // sending quotes) must start anyway. The id is fixed, so every start upserts one schedule.
    this.queue
      .upsertJobScheduler(
        'expiry-sweep',
        { every: EVERY_MS },
        {
          name: 'expiry-sweep',
          // Without a limit every finished sweep (144 a day) stays in Redis for good, and it never evicts.
          opts: { removeOnComplete: 100, removeOnFail: 100 },
        },
      )
      .catch((err: Error) =>
        this.logger.warn(`could not schedule the expiry sweep: ${err.message}`),
      );
    this.worker = new Worker(QUEUE, () => this.sweep(), {
      connection: this.connection,
      prefix,
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }

  async sweep(): Promise<void> {
    const now = new Date();
    const expired = await this.expiry.expireDue(now);
    const reminded = await this.expiry.remindDue(now);
    const closed = await this.expiry.closeDue(now);
    if (expired + reminded + closed > 0) {
      this.logger.log(
        `expired ${expired}, reminders ${reminded}, links closed ${closed}`,
      );
    }
  }
}
