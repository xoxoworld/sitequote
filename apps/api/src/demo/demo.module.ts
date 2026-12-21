import { Global, Module } from '@nestjs/common';
import { BillingClientModule } from '../billing/billing-client.module.js';
import { DemoLimitsService } from './demo-limits.service.js';
import { DemoLinksController } from './demo-links.controller.js';
import { DemoResetScheduler } from './demo-reset.scheduler.js';
import { DemoResetService } from './demo-reset.service.js';

/** The public demo company: what its visitors may not do, and its daily reset. */
@Global()
@Module({
  imports: [BillingClientModule],
  controllers: [DemoLinksController],
  providers: [DemoLimitsService, DemoResetService, DemoResetScheduler],
  exports: [DemoLimitsService],
})
export class DemoModule {}
