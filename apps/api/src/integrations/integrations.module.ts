import { Module } from '@nestjs/common';
import { IntegrationKeysController } from './integration-keys.controller.js';
import { IntegrationKeysService } from './integration-keys.service.js';

/** Partner sites sending quote requests (stage 7). */
@Module({
  controllers: [IntegrationKeysController],
  providers: [IntegrationKeysService],
})
export class IntegrationsModule {}
