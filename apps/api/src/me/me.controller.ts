import type { MeView } from '@sitequote/shared';
import { Controller, Get, NotFoundException } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import type { Principal } from '../auth/principal.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Controller('me')
export class MeController {
  constructor(private readonly prisma: PrismaService) {}

  /** The signed-in staff member and their company. */
  @Get()
  async me(@CurrentUser() user: Principal): Promise<MeView> {
    const company = await this.prisma.tenant.findUnique({
      where: { id: user.tenantId },
      select: { id: true, name: true },
    });
    if (!company) throw new NotFoundException();
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      company,
    };
  }
}
