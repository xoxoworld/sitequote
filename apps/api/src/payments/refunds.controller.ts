import {
  BadRequestException,
  Body,
  Controller,
  Headers,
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
import { RefundDto } from './payments.dto.js';
import { PaymentsService } from './payments.service.js';

/** Staff refunds of a paid deposit: owners and managers, as for approving (demo included). */
@Controller('quotes/:id/versions/:no/payment/refunds')
export class RefundsController {
  constructor(private readonly payments: PaymentsService) {}

  /**
   * `Idempotency-Key` (a UUID made when the refund form opens) is required: the same key again
   * answers with that refund. 201 when Toss settled it (done or failed), 202 while its outcome is
   * not known (the reconcile settles it).
   */
  @Roles('owner', 'manager')
  @Post()
  async create(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) quoteId: string,
    @Param('no', VersionNoPipe) versionNo: number,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: RefundDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!idempotencyKey || !isUUID(idempotencyKey))
      throw new BadRequestException(
        'Idempotency-Key header (a UUID) is required',
      );
    const { deposit, settled } = await this.payments.refund(
      actor,
      { quoteId, versionNo },
      { amount: body.amount, reason: body.reason, idempotencyKey },
    );
    res.status(settled ? 201 : 202);
    return deposit;
  }
}
