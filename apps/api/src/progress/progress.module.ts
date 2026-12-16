import { Module } from '@nestjs/common';
import { StepsController } from './steps.controller.js';
import { StepsService } from './steps.service.js';

/** Construction progress: steps, photos and the customer's progress view. */
@Module({
  controllers: [StepsController],
  providers: [StepsService],
  exports: [StepsService],
})
export class ProgressModule {}
