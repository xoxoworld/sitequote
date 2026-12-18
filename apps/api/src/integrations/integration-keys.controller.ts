import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import type { Principal } from '../auth/principal.js';
import { Roles } from '../auth/roles.decorator.js';
import { refuseInDemo } from '../demo/demo.js';
import { CreateIntegrationKeyDto } from './integration-keys.dto.js';
import { IntegrationKeysService } from './integration-keys.service.js';

/** Keys partner sites use to send quote requests. Owners only; never the shared demo. */
@Roles('owner')
@Controller('integration-keys')
export class IntegrationKeysController {
  constructor(private readonly keys: IntegrationKeysService) {}

  /** Newest first, without the keys themselves. */
  @Get()
  list(@CurrentUser() actor: Principal) {
    refuseInDemo(actor);
    return this.keys.list(actor);
  }

  /** The response is the only time the key is shown. */
  @Post()
  create(
    @CurrentUser() actor: Principal,
    @Body() body: CreateIntegrationKeyDto,
  ) {
    refuseInDemo(actor);
    return this.keys.create(actor, body.name);
  }

  @Post(':id/revoke')
  @HttpCode(204)
  async revoke(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    refuseInDemo(actor);
    await this.keys.revoke(actor, id);
  }
}
