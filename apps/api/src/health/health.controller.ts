import {
  Controller,
  Get,
  HttpException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import {
  HealthCheckService,
  PrismaHealthIndicator,
  type HealthCheckResult,
} from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { PrismaService } from '../prisma/prisma.service.js';
import { RedisHealthIndicator } from './redis.health.js';

type PublicHealth = {
  status: 'ok' | 'error';
  details: Record<string, { status: 'up' | 'down' }>;
};

/** Public bodies carry only up/down per dependency; driver messages stay in the server log. */
function toPublic(result: HealthCheckResult): PublicHealth {
  const details: PublicHealth['details'] = {};
  for (const [key, value] of Object.entries(result.details)) {
    details[key] = { status: value.status === 'up' ? 'up' : 'down' };
  }
  return { status: result.status === 'ok' ? 'ok' : 'error', details };
}

// Load balancers and uptime checks call these without a token.
@Public()
@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(
    private readonly health: HealthCheckService,
    private readonly prismaIndicator: PrismaHealthIndicator,
    private readonly prisma: PrismaService,
    private readonly redisIndicator: RedisHealthIndicator,
  ) {}

  /**
   * The process is up. Never touches dependencies. Not rate limited: the web app asks it for
   * every visitor waiting for a sleeping server, all from the web server's address.
   */
  @SkipThrottle({ default: true, account: true })
  @Get('live')
  async live(): Promise<PublicHealth> {
    return toPublic(await this.health.check([]));
  }

  /** Postgres and Redis answer within 1s each; 503 names whichever is down. */
  @Get('ready')
  async ready(): Promise<PublicHealth> {
    try {
      return toPublic(
        await this.health.check([
          () =>
            this.prismaIndicator.pingCheck('database', this.prisma, {
              timeout: 1000,
            }),
          () => this.redisIndicator.isHealthy('redis'),
        ]),
      );
    } catch (err) {
      if (!(err instanceof HttpException)) throw err;
      const result = err.getResponse() as HealthCheckResult;
      this.logger.warn(`not ready: ${JSON.stringify(result.error)}`);
      throw new ServiceUnavailableException(toPublic(result));
    }
  }
}
