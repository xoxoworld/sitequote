import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import type { Principal } from '../auth/principal.js';
import { Roles } from '../auth/roles.decorator.js';
import { refuseInDemo } from '../demo/demo.js';
import { AcceptInvitationDto, CreateInvitationDto } from './invitations.dto.js';
import { InvitationsService } from './invitations.service.js';

@Controller('invitations')
export class InvitationsController {
  constructor(private readonly invitations: InvitationsService) {}

  /** Returns the one-time token once; share it with the invitee. Expires in 7 days. */
  @Roles('owner')
  @Post()
  create(@CurrentUser() actor: Principal, @Body() body: CreateInvitationDto) {
    refuseInDemo(actor);
    return this.invitations.create(actor, body);
  }

  @Roles('owner')
  @Get()
  list(@CurrentUser() actor: Principal) {
    return this.invitations.list(actor);
  }

  @Roles('owner')
  @Delete(':id')
  @HttpCode(204)
  async cancel(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    refuseInDemo(actor);
    await this.invitations.cancel(actor, id);
  }

  /** Creates the account in the inviting company and signs it in. */
  @Public()
  @Post('accept')
  accept(@Body() body: AcceptInvitationDto) {
    return this.invitations.accept(body);
  }
}
