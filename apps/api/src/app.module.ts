import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthModule } from './auth/auth.module.js';
import { ROOT_ENV_FILE } from './config/env-file.js';
import { parseEnv, type Env } from './config/env.js';
import { HealthModule } from './health/health.module.js';
import { MeModule } from './me/me.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RedisModule } from './redis/redis.module.js';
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
    PrismaModule,
    RedisModule,
    TenancyModule,
    HealthModule,
    AuthModule,
    MeModule,
  ],
})
export class AppModule {}
