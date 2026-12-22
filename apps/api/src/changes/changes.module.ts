import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { BillingClientModule } from '../billing/billing-client.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { ProgressModule } from '../progress/progress.module.js';
import { ChangesController } from './changes.controller.js';
import { ChangesService } from './changes.service.js';

/** Contract changes (stage 11). */
@Module({
  imports: [
    NotificationsModule,
    BillingClientModule,
    OutboxModule,
    AuditModule,
    ProgressModule,
  ],
  controllers: [ChangesController],
  providers: [ChangesService],
  exports: [ChangesService],
})
export class ChangesModule {}
