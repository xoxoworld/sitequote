import { Module } from '@nestjs/common';
import { PublicLinksModule } from '../links/public-links.module.js';
import { PaymentsService } from './payments.service.js';
import { PublicPaymentsController } from './public-payments.controller.js';
import { TossClient } from './toss.client.js';

/** Deposit payments through Toss (stage 9). TossClient is the only code that calls Toss. */
@Module({
  imports: [PublicLinksModule],
  controllers: [PublicPaymentsController],
  providers: [PaymentsService, TossClient],
  exports: [PaymentsService, TossClient],
})
export class PaymentsModule {}
