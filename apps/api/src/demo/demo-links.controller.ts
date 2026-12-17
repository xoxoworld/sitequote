import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Public } from '@nestjs/authentication';
import type { Env } from '../config/env.js';
import { deriveLinkToken } from '../links/link-token.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DEMO_TENANT_ID } from './demo.js';

/** Today's example customer links: their tokens change with every reset. */
@Public()
@Controller('public/demo/links')
export class DemoLinksController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** `kind`: pending (waiting for the customer) or progress (under construction). */
  @Get(':kind')
  async link(@Param('kind') kind: string): Promise<{ token: string }> {
    if (!this.config.get('DEMO_ENABLED', { infer: true }))
      throw new NotFoundException();
    const state = await this.prisma.demoState.findUnique({
      where: { tenantId: DEMO_TENANT_ID },
    });
    const versionId =
      kind === 'pending'
        ? state?.pendingVersionId
        : kind === 'progress'
          ? state?.progressVersionId
          : undefined;
    if (!versionId) throw new NotFoundException();
    // None while a visitor has taken the quote back.
    const link = await this.prisma.customerLink.findFirst({
      where: { tenantId: DEMO_TENANT_ID, versionId, revokedAt: null },
      select: { id: true },
    });
    if (!link) throw new NotFoundException();
    return {
      token: deriveLinkToken(
        this.config.get('LINK_SECRET', { infer: true }),
        link.id,
      ),
    };
  }
}
