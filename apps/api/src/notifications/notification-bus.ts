import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import type { Env } from '../config/env.js';
import { REDIS } from '../redis/redis.module.js';

/** A quote notice names its quote; a partner inquiry (stage 7) names its request. */
export type NotificationEvent = {
  userIds: string[];
  quoteId?: string;
  requestId?: string;
};

/**
 * Carries "new notification" events from whatever process wrote them (a request, the queue
 * worker) to the process holding the sockets, over Redis pub/sub. Rows are already committed
 * when an event is published; a lost event only delays the bell until the next read.
 */
@Injectable()
export class NotificationBus implements OnModuleDestroy {
  private readonly logger = new Logger('NotificationBus');
  private readonly channel: string;
  private subscriber: Redis | null = null;

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    config: ConfigService<Env, true>,
  ) {
    this.channel = `${config.get('QUEUE_PREFIX', { infer: true })}:notifications`;
  }

  /** After commit. Never throws and never waits on Redis for the caller's response. */
  publish(event: NotificationEvent): void {
    if (event.userIds.length === 0) return;
    this.redis
      .publish(this.channel, JSON.stringify(event))
      .catch((err: Error) =>
        this.logger.warn(`publish failed: ${err.message}`),
      );
  }

  /**
   * Its own connection (a subscribed one can do nothing else). Subscribes on every "ready",
   * so Redis being down at boot or restarting later only pauses the events.
   */
  subscribe(handler: (event: NotificationEvent) => void): void {
    const sub = this.redis.duplicate();
    this.subscriber = sub;
    sub.on('error', () => undefined); // The main client already logs outages.
    sub.on('ready', () => {
      sub
        .subscribe(this.channel)
        .catch((err: Error) =>
          this.logger.warn(`subscribe failed: ${err.message}`),
        );
    });
    sub.on('message', (channel: string, raw: string) => {
      if (channel !== this.channel) return;
      try {
        handler(JSON.parse(raw) as NotificationEvent);
      } catch (err) {
        this.logger.warn(`bad event: ${(err as Error).message}`);
      }
    });
    sub.connect().catch(() => undefined);
  }

  onModuleDestroy(): void {
    this.subscriber?.disconnect();
  }
}
