import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { ServerOptions } from 'socket.io';

/**
 * WebSocket transport only, and only from the web app's origin: a page on another site cannot
 * open a socket even with a stolen ticket. A request without Origin (not a browser) passes;
 * it still needs a ticket.
 */
export class RealtimeIoAdapter extends IoAdapter {
  constructor(
    app: INestApplicationContext,
    private readonly webOrigin: string,
  ) {
    super(app);
  }

  override createIOServer(port: number, options?: ServerOptions) {
    return super.createIOServer(port, {
      ...options,
      transports: ['websocket'],
      cors: { origin: this.webOrigin },
      allowRequest: (req, callback) => {
        const origin = req.headers.origin;
        callback(null, origin === undefined || origin === this.webOrigin);
      },
    } as ServerOptions);
  }
}
