import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import type { Principal } from '../auth/principal.js';
import { VersionNoPipe } from '../common/version-no.pipe.js';
import { RejectChangeDto, SaveChangeDto } from './changes.dto.js';
import { ChangesService } from './changes.service.js';

/** Contract changes of an accepted version (stage 11). 404 on any other version. */
@Controller('quotes/:id/versions/:no/changes')
export class ChangesController {
  constructor(private readonly changes: ChangesService) {}

  @Get()
  list(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('no', VersionNoPipe) no: number,
  ) {
    return this.changes.list(actor, id, no);
  }

  @Post()
  create(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('no', VersionNoPipe) no: number,
    @Body() body: SaveChangeDto,
  ) {
    return this.changes.create(actor, id, no, body);
  }

  @Put(':changeNo')
  save(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('no', VersionNoPipe) no: number,
    @Param('changeNo', VersionNoPipe) changeNo: number,
    @Body() body: SaveChangeDto,
  ) {
    return this.changes.save(actor, id, no, changeNo, body);
  }

  @Post(':changeNo/submit')
  submit(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('no', VersionNoPipe) no: number,
    @Param('changeNo', VersionNoPipe) changeNo: number,
  ) {
    return this.changes.review(actor, id, no, changeNo, 'submit');
  }

  @Post(':changeNo/approve')
  approve(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('no', VersionNoPipe) no: number,
    @Param('changeNo', VersionNoPipe) changeNo: number,
  ) {
    return this.changes.review(actor, id, no, changeNo, 'approve');
  }

  @Post(':changeNo/reject')
  reject(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('no', VersionNoPipe) no: number,
    @Param('changeNo', VersionNoPipe) changeNo: number,
    @Body() body: RejectChangeDto,
  ) {
    return this.changes.review(actor, id, no, changeNo, 'reject', body.reason);
  }

  @Post(':changeNo/send')
  send(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('no', VersionNoPipe) no: number,
    @Param('changeNo', VersionNoPipe) changeNo: number,
  ) {
    return this.changes.send(actor, id, no, changeNo);
  }

  @Post(':changeNo/withdraw')
  withdraw(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('no', VersionNoPipe) no: number,
    @Param('changeNo', VersionNoPipe) changeNo: number,
  ) {
    return this.changes.withdraw(actor, id, no, changeNo);
  }
}
