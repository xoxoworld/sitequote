import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import type { Principal } from '../auth/principal.js';
import { Roles } from '../auth/roles.decorator.js';
import { refuseInDemo } from '../demo/demo.js';
import { ChangeRoleDto } from './members.dto.js';
import { MembersService } from './members.service.js';

@Controller('members')
export class MembersController {
  constructor(private readonly members: MembersService) {}

  /** Everyone in your company. */
  @Get()
  list(@CurrentUser() actor: Principal) {
    return this.members.list(actor);
  }

  /** Takes effect on the member's very next request. You cannot change your own role. */
  @Roles('owner')
  @Patch(':id/role')
  changeRole(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ChangeRoleDto,
  ) {
    refuseInDemo(actor);
    return this.members.changeRole(actor, id, body.role);
  }
}
