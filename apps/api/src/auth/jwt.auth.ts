import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import { PrismaService } from '../prisma/prisma.service.js';
import type { Principal } from './principal.js';

/**
 * Verifies the bearer token, then loads the user. Role and company come from this row, not
 * from the token, so a role change or removal applies to the very next request.
 */
@Injectable()
export class JwtAuth extends JwtBearerProvider<Principal> {
  constructor(
    private readonly prisma: PrismaService,
    registry: AuthenticationRegistry,
  ) {
    super({ realm: 'sitequote' });
    registry.registerProvider(this);
  }

  protected async validate({ sub }: JwtClaims): Promise<Principal | null> {
    if (!sub) return null;
    return this.prisma.user.findUnique({
      where: { id: sub },
      select: { id: true, tenantId: true, role: true, email: true, name: true },
    });
  }
}
