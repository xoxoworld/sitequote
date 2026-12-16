import { createHash, randomBytes } from 'node:crypto';
import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import type { Principal } from '../auth/principal.js';
import type { Env } from '../config/env.js';
import { REDIS } from '../redis/redis.module.js';

export const TICKET_TTL_SECONDS = 30;
type Holder = { userId: string; tenantId: string };

/**
 * Single-use tickets for the socket handshake: the web server trades the signed-in staff
 * member's cookie for one, so the browser never holds the access token. Only the hash is
 * stored, for 30 seconds, and redeeming deletes it.
 */
@Injectable()
export class TicketsService {
  private readonly prefix: string;

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    config: ConfigService<Env, true>,
  ) {
    this.prefix = `${config.get('QUEUE_PREFIX', { infer: true })}:rt:ticket:`;
  }

  async issue(p: Principal): Promise<string> {
    const ticket = randomBytes(32).toString('base64url');
    const holder: Holder = { userId: p.id, tenantId: p.tenantId };
    try {
      await this.redis.set(
        this.key(ticket),
        JSON.stringify(holder),
        'EX',
        TICKET_TTL_SECONDS,
      );
    } catch {
      throw new ServiceUnavailableException('Realtime is unavailable');
    }
    return ticket;
  }

  /** The ticket's holder, once; null for anything unknown, used or expired. */
  async redeem(ticket: unknown): Promise<Holder | null> {
    if (typeof ticket !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(ticket))
      return null;
    try {
      const raw = await this.redis.getdel(this.key(ticket));
      return raw ? (JSON.parse(raw) as Holder) : null;
    } catch {
      return null;
    }
  }

  private key(ticket: string): string {
    return this.prefix + createHash('sha256').update(ticket).digest('hex');
  }
}
