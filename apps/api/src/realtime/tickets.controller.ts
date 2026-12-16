import { Controller, Post } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import type { Principal } from '../auth/principal.js';
import { TICKET_TTL_SECONDS, TicketsService } from './tickets.service.js';

@Controller('realtime')
export class TicketsController {
  constructor(private readonly tickets: TicketsService) {}

  /** A 30-second single-use ticket for the notification socket. 503 while Redis is down. */
  @Post('tickets')
  async issue(@CurrentUser() actor: Principal) {
    return {
      ticket: await this.tickets.issue(actor),
      expiresIn: TICKET_TTL_SECONDS,
    };
  }
}
