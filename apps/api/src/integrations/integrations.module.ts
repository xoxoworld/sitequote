import { Module } from '@nestjs/common';
import { InquiriesController } from './inquiries.controller.js';
import { InquiriesService } from './inquiries.service.js';
import { IntegrationKeyGuard } from './integration-key.guard.js';
import { IntegrationKeysController } from './integration-keys.controller.js';
import { IntegrationKeysService } from './integration-keys.service.js';

/** Partner sites sending quote requests (stage 7). */
@Module({
  controllers: [IntegrationKeysController, InquiriesController],
  providers: [IntegrationKeysService, InquiriesService, IntegrationKeyGuard],
})
export class IntegrationsModule {}
