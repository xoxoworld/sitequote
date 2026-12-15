import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

export const OUTBOX_QUEUE = 'outbox';
export const QUEUE_CONNECTION = Symbol('QUEUE_CONNECTION');
export const OUTBOX_QUEUE_TOKEN = Symbol('OUTBOX_QUEUE');

/** BullMQ wants its own connection that retries commands forever (maxRetriesPerRequest: null). */
export function queueConnection(redisUrl: string): Redis {
  return new Redis(redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
}

export function outboxQueue(connection: Redis, prefix: string): Queue {
  return new Queue(OUTBOX_QUEUE, { connection, prefix });
}

/** The data every outbox job carries: the row to process. */
export type OutboxJob = { outboxId: string };
