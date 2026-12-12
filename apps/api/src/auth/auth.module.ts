import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuth } from './jwt.auth.js';
import { PrismaRefreshTokenStore } from './prisma-refresh-token.store.js';

@Module({
  controllers: [AuthController],
  providers: [AuthService, JwtAuth, PrismaRefreshTokenStore],
  exports: [AuthService],
})
export class AuthModule {}
