import { Module } from '@nestjs/common';
import { ChangesModule } from '../changes/changes.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { ProgressModule } from '../progress/progress.module.js';
import { TossModule } from '../payments/toss.module.js';
import { BillingClientModule } from '../billing/billing-client.module.js';
import { QuotesModule } from '../quotes/quotes.module.js';
import { ExpiryModule } from './expiry.module.js';
import { PublicLinksController } from './public-links.controller.js';
import { PublicLinksService } from './public-links.service.js';

@Module({
  imports: [
    QuotesModule,
    ExpiryModule,
    DocumentsModule,
    ProgressModule,
    TossModule,
    BillingClientModule,
    ChangesModule,
  ],
  controllers: [PublicLinksController],
  providers: [PublicLinksService],
  exports: [PublicLinksService],
})
export class PublicLinksModule {}
