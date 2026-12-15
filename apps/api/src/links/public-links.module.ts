import { Module } from '@nestjs/common';
import { QuotesModule } from '../quotes/quotes.module.js';
import { PublicLinksController } from './public-links.controller.js';
import { PublicLinksService } from './public-links.service.js';

@Module({
  imports: [QuotesModule],
  controllers: [PublicLinksController],
  providers: [PublicLinksService],
})
export class PublicLinksModule {}
