import { Body, Controller, HttpCode, Post, Res } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { Throttle, minutes } from '@nestjs/throttler';
import type { Response } from 'express';
import { PaymentsReconcileService } from './payments-reconcile.service.js';

/**
 * Toss calls this directly (not through the web app). No sign-in: the body is only a hint of
 * which order to look up at Toss. 200 for anything we act on or ignore (a forged report
 * included); 503 when Toss did not answer our lookup and 500 when our database fails, so Toss
 * sends it again. The body is read as is (not the global DTO pipe): Toss adds fields over time.
 */
@Public()
@Throttle({ default: { limit: 120, ttl: minutes(1) } })
@Controller('webhooks/toss')
export class WebhooksController {
  constructor(private readonly reconcile: PaymentsReconcileService) {}

  @Post()
  @HttpCode(200)
  async receive(
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ ok: boolean }> {
    if ((await this.reconcile.webhook(body)) === 'unverified') {
      res.status(503);
      return { ok: false };
    }
    return { ok: true };
  }
}
