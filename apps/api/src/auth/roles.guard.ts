import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Role } from '../generated/prisma/enums.js';
import type { Principal } from './principal.js';

export const ROLES_KEY = 'sitequote:roles';

/**
 * Runs after the global authentication guard, which puts the user (loaded from the DB) on
 * `request.user`. AuthenticationContext is empty inside guards, so it is not used here.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!roles) return true;
    const user = context
      .switchToHttp()
      .getRequest<{ user?: Principal | null }>().user;
    return !!user && roles.includes(user.role);
  }
}
