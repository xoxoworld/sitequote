import { Module } from '@nestjs/common';
import { DocumentsModule } from '../documents/documents.module.js';
import { LinksModule } from '../links/links.module.js';
import { TossModule } from '../payments/toss.module.js';
import { QuotesController } from './quotes.controller.js';
import { QuotesService } from './quotes.service.js';

@Module({
  imports: [LinksModule, DocumentsModule, TossModule],
  controllers: [QuotesController],
  providers: [QuotesService],
  exports: [QuotesService],
})
export class QuotesModule {}
