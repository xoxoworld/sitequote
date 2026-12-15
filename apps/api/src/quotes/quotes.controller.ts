import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { ApiProduces } from '@nestjs/swagger';
import { attachment } from '../documents/documents.service.js';
import { CurrentUser } from '@nestjs/authentication';
import type { Principal } from '../auth/principal.js';
import { VersionNoPipe } from '../common/version-no.pipe.js';
import { PageQueryDto } from '../common/page-query.dto.js';
import { SendDto } from '../links/links.dto.js';
import { RejectDto, SaveContentDto } from './quotes.dto.js';
import { QuotesService } from './quotes.service.js';

@Controller()
export class QuotesController {
  constructor(private readonly quotes: QuotesService) {}

  /** Numbers a quote for this request and opens version 1 as your draft. One quote per request. */
  @Post('quote-requests/:id/quote')
  create(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) requestId: string,
  ) {
    return this.quotes.createFromRequest(actor, requestId);
  }

  /** Newest first, each with its live version (if any). */
  @Get('quotes')
  list(@CurrentUser() actor: Principal, @Query() query: PageQueryDto) {
    return this.quotes.list(actor, query.cursor, query.limit);
  }

  @Get('quotes/:id')
  get(@CurrentUser() actor: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.quotes.get(actor, id);
  }

  @Get('quotes/:id/versions/:no')
  getVersion(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('no', VersionNoPipe) no: number,
  ) {
    return this.quotes.getVersion(actor, id, no);
  }

  /** The accepted version's PDF. 409 while the queue is still rendering it. */
  @Get('quotes/:id/versions/:no/pdf')
  @ApiProduces('application/pdf')
  async pdf(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('no', VersionNoPipe) no: number,
  ): Promise<StreamableFile> {
    const file = await this.quotes.pdf(actor, id, no);
    return new StreamableFile(file.body, {
      type: 'application/pdf',
      disposition: attachment(file),
      length: file.body.length,
    });
  }

  /** Replaces a draft's items and validity; the server computes every amount. Author only. */
  @Put('quotes/:id/versions/:no/content')
  saveContent(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('no', VersionNoPipe) no: number,
    @Body() body: SaveContentDto,
  ) {
    return this.quotes.saveContent(actor, id, no, body);
  }

  /** Starts the next version from the approved one (any staff member); it is superseded. */
  @Post('quotes/:id/versions')
  newVersion(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.quotes.newVersion(actor, id);
  }

  /** Author only: sends the draft for internal approval. */
  @Post('quotes/:id/versions/:no/submit')
  submit(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('no', VersionNoPipe) no: number,
  ) {
    return this.quotes.transition(actor, id, no, 'submit');
  }

  /** Owner or manager, not the author (unless the owner is the only approver). */
  @Post('quotes/:id/versions/:no/approve')
  approve(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('no', VersionNoPipe) no: number,
  ) {
    return this.quotes.transition(actor, id, no, 'approve');
  }

  /** Owner or manager: returns the version to its author as a draft. */
  @Post('quotes/:id/versions/:no/reject')
  reject(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('no', VersionNoPipe) no: number,
    @Body() body: RejectDto,
  ) {
    return this.quotes.transition(actor, id, no, 'reject', body.reason);
  }

  /** Owner or manager: sends the approved version to the customer as a link (and email). */
  @Post('quotes/:id/versions/:no/send')
  send(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('no', VersionNoPipe) no: number,
    @Body() body: SendDto,
  ) {
    return this.quotes.sendToCustomer(
      actor,
      id,
      no,
      'send',
      body.customerEmail,
    );
  }

  /** Owner or manager: takes the link back; it stops working at once. */
  @Post('quotes/:id/versions/:no/withdraw')
  withdraw(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('no', VersionNoPipe) no: number,
  ) {
    return this.quotes.withdraw(actor, id, no);
  }

  /** Owner or manager: a withdrawn version goes out again with a new link, while still valid. */
  @Post('quotes/:id/versions/:no/resend')
  resend(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('no', VersionNoPipe) no: number,
    @Body() body: SendDto,
  ) {
    return this.quotes.sendToCustomer(
      actor,
      id,
      no,
      'resend',
      body.customerEmail,
    );
  }
}
