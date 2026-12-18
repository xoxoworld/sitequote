import { Logger, type OnModuleInit } from '@nestjs/common';
import {
  WebSocketGateway,
  WebSocketServer,
  type OnGatewayConnection,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service.js';
import { NotificationBus } from '../notifications/notification-bus.js';
import { TicketsService } from './tickets.service.js';

/** Every socket of one staff member. The only room a socket ever joins. */
const userRoom = (userId: string) => `user:${userId}`;
/**
 * A connection is re-checked this often: the server closes it and the client comes back with a
 * fresh ticket, so someone removed from the company stops hearing within this time.
 */
export const RECHECK_MS = 15 * 60_000;

@WebSocketGateway()
export class NotificationsGateway implements OnGatewayConnection, OnModuleInit {
  private readonly logger = new Logger('NotificationsGateway');
  @WebSocketServer() private readonly server!: Server;

  constructor(
    private readonly tickets: TicketsService,
    private readonly prisma: PrismaService,
    private readonly bus: NotificationBus,
  ) {}

  onModuleInit(): void {
    // The event names only the quote or the request; the browser reads the rest through the API.
    this.bus.subscribe(({ userIds, quoteId, requestId }) => {
      const payload = quoteId === undefined ? { requestId } : { quoteId };
      for (const id of userIds)
        this.server.to(userRoom(id)).emit('notification', payload);
    });
  }

  /** Nest runs no guards here: the ticket is the handshake's only credential. */
  async handleConnection(client: Socket): Promise<void> {
    const holder = await this.tickets.redeem(client.handshake.auth?.ticket);
    const user = holder
      ? await this.prisma.user
          .findFirst({
            where: { id: holder.userId, tenantId: holder.tenantId },
            select: { id: true },
          })
          .catch((err: Error) => {
            this.logger.warn(`user check failed: ${err.message}`);
            return null;
          })
      : null;
    if (!user) {
      client.disconnect(true);
      return;
    }
    await client.join(userRoom(user.id));
    const recheck = setTimeout(() => client.disconnect(true), RECHECK_MS);
    client.on('disconnect', () => clearTimeout(recheck));
    client.emit('ready');
  }
}
