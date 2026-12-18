import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpException,
  HttpStatus,
  PayloadTooLargeException,
  Post,
  Req,
  Res,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Request, Response } from 'express';
import {
  type IntegrationCaller,
  IntegrationKeyGuard,
} from './integration-key.guard.js';
import { InboundInquiryDto } from './inquiries.dto.js';
import { InquiriesService } from './inquiries.service.js';

const MAX_BODY_BYTES = 10 * 1024;

/**
 * Quote requests from a partner site (stage 7). No staff sign-in: the key in the Authorization
 * header names the company. The body is validated here, not by the global pipe, so unknown
 * fields are dropped instead of refused and a bad field is 422.
 */
@Public()
@UseGuards(IntegrationKeyGuard)
@Controller('integrations/inquiries')
export class InquiriesController {
  constructor(private readonly inquiries: InquiriesService) {}

  /** 201 with the new request's id; 200 with the same id when the Idempotency-Key was seen. */
  @Post()
  async receive(
    @Req() req: Request & { integration: IntegrationCaller },
    @Res({ passthrough: true }) res: Response,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: unknown,
  ): Promise<{ id: string }> {
    if (Number(req.headers['content-length'] ?? 0) > MAX_BODY_BYTES)
      throw new PayloadTooLargeException();
    if (!idempotencyKey || idempotencyKey.length > 100)
      throw new BadRequestException(
        'Idempotency-Key header of 1 to 100 characters is required',
      );
    const dto = await toDto(body);

    const result = await this.inquiries.receive(
      req.integration.tenantId,
      idempotencyKey,
      dto,
      new Date(),
    );
    if (result.kind === 'limited') {
      res.setHeader('Retry-After', String(result.retryAfter));
      throw new HttpException(
        'Too many requests until the next reset',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    res.status(result.kind === 'created' ? 201 : 200);
    return { id: result.id };
  }
}

async function toDto(body: unknown): Promise<InboundInquiryDto> {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw new BadRequestException('A JSON object is required');
  const dto = plainToInstance(InboundInquiryDto, body, {
    excludeExtraneousValues: false,
  });
  const errors = await validate(dto, { whitelist: true });
  if (errors.length > 0)
    throw new UnprocessableEntityException(
      errors.flatMap((e) => Object.values(e.constraints ?? {})),
    );
  return dto;
}
