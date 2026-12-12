import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import type { Principal } from '../auth/principal.js';
import { PageQueryDto } from '../common/page-query.dto.js';
import { CreateQuoteRequestDto } from './quote-requests.dto.js';
import { QuoteRequestsService } from './quote-requests.service.js';

@Controller('quote-requests')
export class QuoteRequestsController {
  constructor(private readonly requests: QuoteRequestsService) {}

  /** Registers a customer's request (any staff member). */
  @Post()
  create(@CurrentUser() actor: Principal, @Body() body: CreateQuoteRequestDto) {
    return this.requests.create(actor, body);
  }

  /** Newest first. Pass `nextCursor` back as `cursor` for the next page. */
  @Get()
  list(@CurrentUser() actor: Principal, @Query() query: PageQueryDto) {
    return this.requests.list(actor, query.cursor, query.limit);
  }

  @Get(':id')
  get(@CurrentUser() actor: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.requests.get(actor, id);
  }
}
