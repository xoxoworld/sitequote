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

  async onModuleInit(): Promise<void> {
    if (!this.config.get('WORKER_ENABLED', { infer: true })) return;
    const prefix = this.config.get('QUEUE_PREFIX', { infer: true });
    this.queue = new Queue(QUEUE, { connection: this.connection, prefix });
    // One scheduler however many processes start: the id is fixed.
    await this.queue.upsertJobScheduler(
      'expiry-sweep',
      { every: EVERY_MS },
      { name: 'expiry-sweep' },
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
    if (expired + reminded > 0) {
      this.logger.log(`expired ${expired}, reminders ${reminded}`);
    }
  }
}
