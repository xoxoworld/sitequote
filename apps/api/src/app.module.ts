import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ThrottlerModule, hours, minutes } from '@nestjs/throttler';
import { AppThrottlerGuard } from './throttle.guard.js';
import { AuditModule } from './audit/audit.module.js';
import { clientIp } from './common/client-ip.js';
import { InvitationsModule } from './invitations/invitations.module.js';
import { IntegrationsModule } from './integrations/integrations.module.js';
import {
  bearerKey,
  isIntegrationRequest,
} from './integrations/integration-key.guard.js';
import { hashIntegrationKey } from './integrations/integration-key.js';
import { accountEmail } from './auth/account-email.js';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthModule } from './auth/auth.module.js';
import { ROOT_ENV_FILE } from './config/env-file.js';
import { parseEnv, type Env } from './config/env.js';
import { isDemoEmail } from './demo/demo.js';
import { DemoModule } from './demo/demo.module.js';
import { HealthModule } from './health/health.module.js';
import { MembersModule } from './members/members.module.js';
import { MeModule } from './me/me.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';
import { OutboxModule } from './outbox/outbox.module.js';
import { ExpiryModule } from './links/expiry.module.js';
import { PublicLinksModule } from './links/public-links.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { BillingModule } from './billing/billing.module.js';
import { ProgressModule } from './progress/progress.module.js';
import { ChangesModule } from './changes/changes.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { QuoteRequestsModule } from './quote-requests/quote-requests.module.js';
import { QuotesModule } from './quotes/quotes.module.js';
import { RedisModule } from './redis/redis.module.js';
import { StorageModule } from './storage/storage.module.js';
import { TenancyModule } from './tenancy/tenancy.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // The repo-root .env, found from this file's location.
      envFilePath: [ROOT_ENV_FILE],
      validate: parseEnv,
    }),
    // Every route needs a signed-in user from here on, unless marked @Public().
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        accessToken: {
          key: config.get('JWT_SECRET', { infer: true }),
          issuer: 'sitequote',
          audience: 'sitequote-api',
          ttl: '15m',
        },
        refreshToken: { ttl: '14d', absoluteTtl: '30d' },
      }),
    }),
    // In-memory counters: one API instance. Move to Redis storage before scaling out.
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const secret = config.get('WEB_PROXY_SECRET', { infer: true });
        return {
          throttlers: [
            // Per client IP, on every route.
            { name: 'default', ttl: minutes(1), limit: 100 },
            // Per account and client IP, wherever the request body names an email. Not for the
            // demo accounts: one office may press the same button many times.
            {
              name: 'account',
              ttl: minutes(15),
              limit: 5,
              skipIf: (context) => {
                const email = accountEmail(context.switchToHttp().getRequest());
                return (
                  !email ||
                  isDemoEmail(email) ||
                  isIntegrationRequest(context.switchToHttp().getRequest())
                );
              },
              getTracker: (req) =>
                `${accountEmail(req)}|${clientIp(req, secret)}`,
            },
            // Per partner key, on the partner routes only (stage 7).
            {
              name: 'integration',
              ttl: hours(1),
              limit: 60,
              skipIf: (context) =>
                !isIntegrationRequest(context.switchToHttp().getRequest()),
              getTracker: (req) => hashIntegrationKey(bearerKey(req)),
            },
          ],
          getTracker: (req) => clientIp(req, secret),
        };
      },
    }),
    PrismaModule,
    RedisModule,
    StorageModule,
    TenancyModule,
    DemoModule,
    HealthModule,
    AuditModule,
    AuthModule,
    MeModule,
    InvitationsModule,
    MembersModule,
    QuoteRequestsModule,
    QuotesModule,
    OutboxModule,
    NotificationsModule,
    RealtimeModule,
    PublicLinksModule,
    PaymentsModule,
    BillingModule,
    ProgressModule,
    ChangesModule,
    ExpiryModule,
    IntegrationsModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],
})
export class AppModule {}
