import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { PhotosController } from './photos.controller.js';
import { PhotosService } from './photos.service.js';
import { StepsController } from './steps.controller.js';
import { StepsService } from './steps.service.js';

/** Construction progress: steps, photos and the customer's progress view. */
@Module({
  imports: [AuditModule],
  controllers: [StepsController, PhotosController],
  providers: [StepsService, PhotosService],
  exports: [StepsService, PhotosService],
})
export class ProgressModule {}
