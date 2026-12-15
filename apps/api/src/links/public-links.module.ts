import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module.js';
import { QuotesModule } from '../quotes/quotes.module.js';
import { ExpiryModule } from './expiry.module.js';
import { PublicLinksController } from './public-links.controller.js';
import { PublicLinksService } from './public-links.service.js';

@Module({
  imports: [QuotesModule, ExpiryModule, DocumentsModule],
  controllers: [PublicLinksController],
  providers: [PublicLinksService],
})
export class PublicLinksModule {}
