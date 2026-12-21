import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { isUUID } from 'class-validator';
import type { Response } from 'express';
import type { Principal } from '../auth/principal.js';
import { Roles } from '../auth/roles.decorator.js';
import { VersionNoPipe } from '../common/version-no.pipe.js';
import { CancelClaimDto } from './billing.dto.js';
import { BillingService } from './billing.service.js';

/** Progress billing of an accepted version (stage 10). Reading: all staff; changes: owners and managers. */
@Controller('quotes/:id/versions/:no/billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get()
  view(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) quoteId: string,
    @Param('no', VersionNoPipe) versionNo: number,
  ) {
    return this.billing.view(actor, { quoteId, versionNo });
  }

  /**
   * `Idempotency-Key` (a UUID made when the form opens) is required: the same key again answers
   * with the same round (200) instead of making another (201).
   */
  @Roles('owner', 'manager')
  @Post('claims')
  async create(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) quoteId: string,
    @Param('no', VersionNoPipe) versionNo: number,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!idempotencyKey || !isUUID(idempotencyKey))
      throw new BadRequestException(
        'Idempotency-Key header (a UUID) is required',
      );
    const { claim, created } = await this.billing.create(
      actor,
      { quoteId, versionNo },
      idempotencyKey,
    );
    res.status(created ? 201 : 200);
    return claim;
  }

  @Roles('owner', 'manager')
  @Post('claims/:claimId/paid')
  @HttpCode(200)
  markPaid(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) quoteId: string,
    @Param('no', VersionNoPipe) versionNo: number,
    @Param('claimId', ParseUUIDPipe) claimId: string,
  ) {
    return this.billing.markPaid(actor, { quoteId, versionNo }, claimId);
  }

  @Roles('owner', 'manager')
  @Post('claims/:claimId/cancel')
  @HttpCode(200)
  cancel(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) quoteId: string,
    @Param('no', VersionNoPipe) versionNo: number,
    @Param('claimId', ParseUUIDPipe) claimId: string,
    @Body() body: CancelClaimDto,
  ) {
    return this.billing.cancel(
      actor,
      { quoteId, versionNo },
      claimId,
      body.reason,
    );
  }
}
