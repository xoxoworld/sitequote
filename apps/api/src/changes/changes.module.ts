import { Module } from '@nestjs/common';
import { BillingClientModule } from '../billing/billing-client.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { ChangesController } from './changes.controller.js';
import { ChangesService } from './changes.service.js';

/** Contract changes (stage 11). */
@Module({
  imports: [NotificationsModule, BillingClientModule, OutboxModule],
  controllers: [ChangesController],
  providers: [ChangesService],
  exports: [ChangesService],
})
export class ChangesModule {}
