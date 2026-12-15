import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import type { UnreadCount } from '@sitequote/shared';
import type { Principal } from '../auth/principal.js';
import { PageQueryDto } from '../common/page-query.dto.js';
import { NotificationsService } from './notifications.service.js';

/** Each staff member's own notifications; another person's id is 404. */
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  /** Newest first. */
  @Get()
  list(@CurrentUser() actor: Principal, @Query() query: PageQueryDto) {
    return this.notifications.list(actor, query.cursor, query.limit);
  }

  @Get('unread-count')
  async unreadCount(@CurrentUser() actor: Principal): Promise<UnreadCount> {
    return { unread: await this.notifications.unreadCount(actor) };
  }

  /** Marks one read; reading it again keeps the first time. */
  @Post(':id/read')
  @HttpCode(204)
  markRead(
    @CurrentUser() actor: Principal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.notifications.markRead(actor, id);
  }

  @Post('read-all')
  @HttpCode(204)
  markAllRead(@CurrentUser() actor: Principal) {
    return this.notifications.markAllRead(actor);
  }
}
