import { Module } from '@nestjs/common';
import { TossClient } from './toss.client.js';

/** The Toss client on its own, so the link view can ask whether payments are on without a cycle. */
@Module({
  providers: [TossClient],
  exports: [TossClient],
})
export class TossModule {}
