import { Body, Controller, HttpCode, Param, Post, Res } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { Throttle, minutes } from '@nestjs/throttler';
import type { Response } from 'express';
import { ConfirmPaymentDto } from './payments.dto.js';
import { PaymentsService } from './payments.service.js';

/** The deposit through the customer's link: same rules and limits as the link itself. */
@Public()
@Throttle({ default: { limit: 30, ttl: minutes(1) } })
@Controller('public/links/:token/payment')
export class PublicPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  /** The order to open the Toss payment window with; the same open order until it is used. */
  @Post()
  @HttpCode(200)
  order(@Param('token') token: string) {
    return this.payments.openOrder(token);
  }

  /** 200 with the paid deposit, or 202 `processing` while the outcome is not known. */
  @Post('confirm')
  @HttpCode(200)
  async confirm(
    @Param('token') token: string,
    @Body() body: ConfirmPaymentDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const deposit = await this.payments.confirm(token, body);
    if (deposit.status === 'processing') res.status(202);
    return deposit;
  }
}
