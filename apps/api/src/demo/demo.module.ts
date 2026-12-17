import { Global, Module } from '@nestjs/common';
import { DemoLimitsService } from './demo-limits.service.js';
import { DemoResetService } from './demo-reset.service.js';

/** The public demo company: what its visitors may not do, and its daily reset. */
@Global()
@Module({
  providers: [DemoLimitsService, DemoResetService],
  exports: [DemoLimitsService],
})
export class DemoModule {}
