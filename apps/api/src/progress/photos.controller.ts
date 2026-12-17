import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '@nestjs/authentication';
import type { Principal } from '../auth/principal.js';
import { PhotosService } from './photos.service.js';

/** Largest photo accepted, before it is made smaller. */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

/** Photos of a step, for any signed-in staff member. */
@Controller('progress')
export class PhotosController {
  constructor(private readonly photos: PhotosService) {}

  /** Multipart field `file`: JPEG, PNG or WebP up to 10 MB and 25 megapixels. 413 when larger, 415 when not a photo. */
  @Post('steps/:stepId/photos')
  @UseInterceptors(
    // No storage given: multer keeps the file in memory; past the limit Nest answers 413.
    FileInterceptor('file', {
      limits: { fileSize: MAX_PHOTO_BYTES, files: 1 },
    }),
  )
  upload(
    @CurrentUser() actor: Principal,
    @Param('stepId', ParseUUIDPipe) stepId: string,
    @UploadedFile() file: { buffer: Buffer } | undefined,
  ) {
    if (!file) throw new BadRequestException('Attach the photo as "file"');
    return this.photos.upload(actor, stepId, file.buffer);
  }

  @Delete('photos/:photoId')
  @HttpCode(204)
  async remove(
    @CurrentUser() actor: Principal,
    @Param('photoId', ParseUUIDPipe) photoId: string,
  ): Promise<void> {
    await this.photos.remove(actor, photoId);
  }

  /** `size`: original, view (≤1600 px WebP) or thumb (400 px WebP). */
  @Get('photos/:photoId/:size')
  async file(
    @CurrentUser() actor: Principal,
    @Param('photoId', ParseUUIDPipe) photoId: string,
    @Param('size') size: string,
  ): Promise<StreamableFile> {
    const { body, contentType } = await this.photos.file(
      actor.tenantId,
      photoId,
      size,
    );
    return new StreamableFile(body, {
      type: contentType,
      disposition: 'inline',
    });
  }
}
