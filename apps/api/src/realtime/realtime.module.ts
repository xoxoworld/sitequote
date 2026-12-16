import { Module } from '@nestjs/common';
import { NotificationsGateway } from './notifications.gateway.js';
import { TicketsController } from './tickets.controller.js';
import { TicketsService } from './tickets.service.js';

/** The socket side of notifications: tickets and the gateway (the bus is global). */
@Module({
  controllers: [TicketsController],
  providers: [TicketsService, NotificationsGateway],
})
export class RealtimeModule {}
