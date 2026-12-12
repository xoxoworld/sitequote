import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { parseEnv } from './config/env.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // The repo-root .env (npm runs workspace scripts from apps/api).
      envFilePath: ['../../.env'],
      validate: parseEnv,
    }),
  ],
})
export class AppModule {}
