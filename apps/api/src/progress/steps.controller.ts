import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import type { Principal } from '../auth/principal.js';
import { Roles } from '../auth/roles.decorator.js';
import { AddStepDto, PatchStepDto, StepOrderDto } from './steps.dto.js';
import { StepsService } from './steps.service.js';

/** Construction steps of an accepted quote (spec stage 6). Writes on any other quote are 409. */
@Controller()
export class StepsController {
  constructor(private readonly steps: StepsService) {}

  /** The accepted version's steps and overall progress. 404 when nothing was accepted. */
  @Get('quotes/:id/progress')
  get(@CurrentUser() actor: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.steps.get(actor, id);
  }

  /** Appends a step. */
  @Post('quotes/:id/progress/steps')
  @Roles('owner', 'manager')
  add(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: AddStepDto,
  ) {
    return this.steps.add(actor, id, body.name);
  }

  /** Every step id in the new order; 409 when the steps changed meanwhile. */
  @Put('quotes/:id/progress/order')
  @Roles('owner', 'manager')
  reorder(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: StepOrderDto,
  ) {
    return this.steps.reorder(actor, id, body.stepIds);
  }

  /** Dates, status, percent and memo (anyone); the name (owner, manager). */
  @Patch('progress/steps/:stepId')
  patch(
    @CurrentUser() actor: Principal,
    @Param('stepId', ParseUUIDPipe) stepId: string,
    @Body() body: PatchStepDto,
  ) {
    return this.steps.patch(actor, stepId, body);
  }

  /** Removes the step and its photos. */
  @Delete('progress/steps/:stepId')
  @Roles('owner', 'manager')
  @HttpCode(204)
  async remove(
    @CurrentUser() actor: Principal,
    @Param('stepId', ParseUUIDPipe) stepId: string,
  ): Promise<void> {
    await this.steps.remove(actor, stepId);
  }
}
