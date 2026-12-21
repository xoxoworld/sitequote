import { Module } from '@nestjs/common';
import { BillingClient } from './billing.client.js';

/** The billing client on its own, so the link view and the demo reset can use it without a cycle. */
@Module({
  providers: [BillingClient],
  exports: [BillingClient],
})
export class BillingClientModule {}
