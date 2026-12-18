import { Module } from '@nestjs/common';
import { PublicLinksModule } from '../links/public-links.module.js';
import { PaymentsReconcileService } from './payments-reconcile.service.js';
import { PaymentsScheduler } from './payments.scheduler.js';
import { PaymentsService } from './payments.service.js';
import { PublicPaymentsController } from './public-payments.controller.js';
import { RefundsController } from './refunds.controller.js';
import { TossModule } from './toss.module.js';
import { WebhooksController } from './webhooks.controller.js';

/** Deposit payments through Toss (stage 9). TossClient is the only code that calls Toss. */
@Module({
  imports: [PublicLinksModule, TossModule],
  controllers: [
    PublicPaymentsController,
    WebhooksController,
    RefundsController,
  ],
  providers: [PaymentsService, PaymentsReconcileService, PaymentsScheduler],
  exports: [PaymentsService, TossModule],
})
export class PaymentsModule {}
