import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  StreamableFile,
} from '@nestjs/common';
import { ApiProduces } from '@nestjs/swagger';
import { attachment } from '../documents/documents.service.js';
import { ConfigService } from '@nestjs/config';
import { Public } from '@nestjs/authentication';
import { Throttle, minutes } from '@nestjs/throttler';
import type { Request } from 'express';
import { clientIp } from '../common/client-ip.js';
import { VersionNoPipe } from '../common/version-no.pipe.js';
import type { Env } from '../config/env.js';
import {
  DeclineChangeDto,
  DeclineDto,
  RequestChangesDto,
} from './public-links.dto.js';
import {
  PublicLinksService,
  type DecisionMeta,
} from './public-links.service.js';

/** The customer's link. No sign-in; 30 requests a minute per address. */
@Public()
@Throttle({ default: { limit: 30, ttl: minutes(1) } })
@Controller('public/links/:token')
export class PublicLinksController {
  constructor(
    private readonly links: PublicLinksService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Get()
  view(@Param('token') token: string) {
    return this.links.view(token);
  }

  /** The accepted quote's PDF. 404 before acceptance, 409 while it is being rendered. */
  @Get('pdf')
  @ApiProduces('application/pdf')
  async pdf(@Param('token') token: string): Promise<StreamableFile> {
    const file = await this.links.pdf(token);
    return new StreamableFile(file.body, {
      type: 'application/pdf',
      disposition: attachment(file),
      length: file.body.length,
    });
  }

  /**
   * A ready step photo of this quote, `size` view or thumb (WebP). A page of thumbnails asks for
   * many at once, so this route has its own, larger limit.
   */
  @Get('photos/:photoId/:size')
  @Throttle({ default: { limit: 300, ttl: minutes(1) } })
  @ApiProduces('image/webp')
  async photo(
    @Param('token') token: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
    @Param('size') size: string,
  ): Promise<StreamableFile> {
    const file = await this.links.photo(token, photoId, size);
    return new StreamableFile(file.body, {
      type: file.contentType,
      disposition: 'inline',
      length: file.body.length,
    });
  }

  /** Accepts the quote: this is the contract (spec §4.2). Once only. */
  @Post('accept')
  @HttpCode(200)
  accept(@Param('token') token: string, @Req() req: Request) {
    return this.links.decide(token, 'accept', undefined, this.meta(req));
  }

  @Post('request-changes')
  @HttpCode(200)
  requestChanges(
    @Param('token') token: string,
    @Body() body: RequestChangesDto,
    @Req() req: Request,
  ) {
    return this.links.decide(
      token,
      'request_changes',
      body.reason,
      this.meta(req),
    );
  }

  @Post('decline')
  @HttpCode(200)
  decline(
    @Param('token') token: string,
    @Body() body: DeclineDto,
    @Req() req: Request,
  ) {
    const reason =
      body.reason === 'other' ? `other: ${body.detail!}` : body.reason;
    return this.links.decide(token, 'decline', reason, this.meta(req));
  }

  /** Accepts a contract change (stage 11): the contract and its steps move with it. Once only. */
  @Post('changes/:changeNo/accept')
  @HttpCode(200)
  acceptChange(
    @Param('token') token: string,
    @Param('changeNo', VersionNoPipe) changeNo: number,
    @Req() req: Request,
  ) {
    return this.links.decideChange(
      token,
      changeNo,
      'accept',
      undefined,
      this.meta(req),
    );
  }

  @Post('changes/:changeNo/decline')
  @HttpCode(200)
  declineChange(
    @Param('token') token: string,
    @Param('changeNo', VersionNoPipe) changeNo: number,
    @Body() body: DeclineChangeDto,
    @Req() req: Request,
  ) {
    return this.links.decideChange(
      token,
      changeNo,
      'decline',
      body.reason || undefined,
      this.meta(req),
    );
  }

  private meta(req: Request): DecisionMeta {
    return {
      clientIp: clientIp(
        req,
        this.config.get('WEB_PROXY_SECRET', { infer: true }),
      ),
      userAgent: req.get('user-agent'),
    };
  }
}
