import { Module } from '@nestjs/common';
import { QuotesModule } from '../quotes/quotes.module.js';
import { ExpiryScheduler } from './expiry.scheduler.js';
import { ExpiryService } from './expiry.service.js';

@Module({
  imports: [QuotesModule],
  providers: [ExpiryService, ExpiryScheduler],
  exports: [ExpiryService],
})
export class ExpiryModule {}
