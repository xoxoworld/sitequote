import { Global, Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller.js';
import { NotificationBus } from './notification-bus.js';
import { NotificationsService } from './notifications.service.js';

/** Global like the outbox: every module that moves a quote records its notifications. */
@Global()
@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationBus],
  exports: [NotificationsService, NotificationBus],
})
export class NotificationsModule {}
