import { Module } from '@nestjs/common';
import { BillingClientModule } from './billing-client.module.js';
import { BillingController } from './billing.controller.js';
import { BillingService } from './billing.service.js';

/** Staff progress billing (stage 10); BillingClient is the only code that calls billing. */
@Module({
  imports: [BillingClientModule],
  controllers: [BillingController],
  providers: [BillingService],
})
export class BillingModule {}
