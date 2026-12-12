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
      }),
    });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
