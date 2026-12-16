import { Module } from '@nestjs/common';
import { StepsService } from './steps.service.js';

/** Construction progress: steps, photos and the customer's progress view. */
@Module({
  providers: [StepsService],
  exports: [StepsService],
})
export class ProgressModule {}
