import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ROOT_ENV_FILE } from './config/env-file.js';
import { parseEnv } from './config/env.js';
import { HealthModule } from './health/health.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { TenancyModule } from './tenancy/tenancy.module.js';
import { RedisModule } from './redis/redis.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // The repo-root .env (npm runs workspace scripts from apps/api).
      envFilePath: [ROOT_ENV_FILE],
      validate: parseEnv,
    }),
    PrismaModule,
    RedisModule,
    TenancyModule,
    HealthModule,
  ],
})
export class AppModule {}
