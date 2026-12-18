import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { Throttle, minutes } from '@nestjs/throttler';
import { PaymentsReconcileService } from './payments-reconcile.service.js';

/**
 * Toss calls this directly (not through the web app). No sign-in: the body is only a hint of
 * which order to look up at Toss. 200 for anything we do not act on; 500 only when our database
 * fails, so Toss sends it again. The body is read as is (not the global DTO pipe): Toss adds
 * fields over time.
 */
@Public()
@Throttle({ default: { limit: 120, ttl: minutes(1) } })
@Controller('webhooks/toss')
export class WebhooksController {
  constructor(private readonly reconcile: PaymentsReconcileService) {}

  @Post()
  @HttpCode(200)
  async receive(@Body() body: unknown): Promise<{ ok: true }> {
    await this.reconcile.webhook(body);
    return { ok: true };
  }
}
