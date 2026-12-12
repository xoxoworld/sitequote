import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import type { Env } from '../config/env.js';

/**
 * Connects lazily on the first query, so the app still boots (and /health/live answers)
 * while Postgres is down.
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(config: ConfigService<Env, true>) {
    super({
      adapter: new PrismaPg({
        connectionString: config.get('DATABASE_URL', { infer: true }),
        // Bounds a connect to an unresponsive host; otherwise shutdown waits on it forever.
        connectionTimeoutMillis: 5000,
        // Bounds a query on an open connection: the server cancels after 5s, and the client gives up
        // at 6s if the network itself has stalled. keepAlive lets the OS notice a dead peer sooner.
        statement_timeout: 5000,
        query_timeout: 6000,
        keepAlive: true,
      }),
    });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
