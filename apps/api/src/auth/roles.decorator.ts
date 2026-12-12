import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import { ApiForbiddenResponse } from '@nestjs/swagger';
import type { Role } from '../generated/prisma/enums.js';
import { ROLES_KEY, RolesGuard } from './roles.guard.js';

/** Only these roles may call the route; anyone else signed in gets 403. */
export function Roles(...roles: Role[]) {
  return applyDecorators(
    SetMetadata(ROLES_KEY, roles),
    UseGuards(RolesGuard),
    ApiForbiddenResponse({ description: `Only ${roles.join(', ')}` }),
  );
}
