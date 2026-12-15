import { Global, Inject, Module, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Env } from '../config/env.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { LogMailer, MAILER, MemoryMailer } from '../mail/mailer.js';
import { ResendMailer } from '../mail/resend.mailer.js';
import { OutboxDispatcher } from './outbox.dispatcher.js';
import { OutboxService } from './outbox.service.js';
import { OutboxWorker } from './outbox.worker.js';
import {
  OUTBOX_QUEUE_TOKEN,
  outboxQueue,
  QUEUE_CONNECTION,
  queueConnection,
} from './queue.js';

@Global()
@Module({
  imports: [DocumentsModule],
  providers: [
    {
      provide: QUEUE_CONNECTION,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        queueConnection(config.get('REDIS_URL', { infer: true })),
    },
    {
      provide: OUTBOX_QUEUE_TOKEN,
      inject: [QUEUE_CONNECTION, ConfigService],
      useFactory: (connection: Redis, config: ConfigService<Env, true>) =>
        outboxQueue(connection, config.get('QUEUE_PREFIX', { infer: true })),
    },
    {
      provide: MAILER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        switch (config.get('MAIL_DRIVER', { infer: true })) {
          case 'memory':
            return new MemoryMailer();
          case 'resend':
            return new ResendMailer(
              config.get('RESEND_API_KEY', { infer: true })!,
              config.get('MAIL_FROM', { infer: true })!,
            );
          default:
            return new LogMailer();
        }
      },
    },
    OutboxDispatcher,
    OutboxService,
    OutboxWorker,
  ],
  exports: [OutboxService, MAILER, QUEUE_CONNECTION],
})
export class OutboxModule implements OnModuleDestroy {
  constructor(
    @Inject(OUTBOX_QUEUE_TOKEN) private readonly queue: Queue,
    @Inject(QUEUE_CONNECTION) private readonly connection: Redis,
  ) {}

  /** After the worker (a provider) has closed: the queue, then its connection. */
  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
    this.connection.disconnect();
  }
}
