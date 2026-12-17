import { Global, Module } from '@nestjs/common';
import { DemoLimitsService } from './demo-limits.service.js';

/** The public demo company: what its visitors may not do, and its daily reset. */
@Global()
@Module({
  providers: [DemoLimitsService],
  exports: [DemoLimitsService],
})
export class DemoModule {}
