import { Global, Module } from '@nestjs/common';
import { NotificationsService } from './notifications.service.js';

/** Global like the outbox: every module that moves a quote records its notifications. */
@Global()
@Module({
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
