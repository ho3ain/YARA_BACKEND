import {
  Controller,
  Get,
  Param,
  Put,
  Query,
  Body,
  UseGuards,
  ForbiddenException,
  ParseUUIDPipe,
} from '@nestjs/common';

import { NotificationQueryService } from '../services/notificationQuery.service';
import { NotificationStatusService } from '../services/notificationStatus.service';

import { UpdateNotificationStatusDto } from '../dto/update-notification-status.dto';
import { FilterNotificationDto } from '../dto/filter-notification.dto';

import { Notification as NotificationEntity } from '../../../entities/notification/notification.entity';

import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';

/**
 * SUPER-ADMIN FOUNDATION — the platform-admin roles for this controller.
 *
 * `super_admin` is a REAL role on the same official pipeline (role →
 * RolesGuard) and mirrors `admin`'s platform-level reach, exactly like the
 * already-extended notificationAdmin controller. Before this constant the
 * role lists and the in-handler ownership checks only recognised `admin`,
 * so the operations panel's shared shell (which polls
 * `GET /notifications/unread-count` on EVERY page) answered 403 for a
 * super_admin on all seven admin routes. No guard is removed or bypassed —
 * patient/support scoping is untouched and patient-owned notifications stay
 * patient-owned: only the platform-admin branch widens from `admin` to
 * {admin, super_admin}.
 */
const PLATFORM_ADMIN_ROLES: ReadonlySet<UserRole> = new Set([
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
]);
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

@ApiTags('notifications')
@Controller('notifications')
@UseGuards(JwtAccessGuard, RolesGuard)
@ApiBearerAuth('bearer')
export class NotificationController {
  constructor(
    private readonly queryService: NotificationQueryService,
    private readonly statusService: NotificationStatusService,
  ) {}

  @ApiBearerAuth('bearer')
  @Get('unread-count')
  @Roles(UserRole.PATIENT, UserRole.SUPPORT, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async getUnreadCount(@AuthUser() actor: AuthenticatedUser) {
    return this.queryService.getUnreadCount(actor.user_id);
  }

  @ApiBearerAuth('bearer')
  @Get()
  @Roles(UserRole.PATIENT, UserRole.SUPPORT, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async findAll(
    @Query() filterDto: FilterNotificationDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    if (!PLATFORM_ADMIN_ROLES.has(actor.role)) {
      filterDto.user_id = actor.user_id;
    }

    return this.queryService.findAll(filterDto);
  }

  @Get(':id')
  @Roles(UserRole.PATIENT, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async findOne(
    // B-FIX: a non-uuid path segment used to reach the query builder and
    // crash as a 500 (Postgres "invalid input syntax for type uuid").
    // Malformed client input is a 400, not a server error.
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUser() actor: AuthenticatedUser,
  ): Promise<NotificationEntity> {
    const notification = await this.queryService.findOne(id);

    if (
      notification.user_id !== actor.user_id &&
      !PLATFORM_ADMIN_ROLES.has(actor.role)
    ) {
      throw new ForbiddenException(
        'You are not authorized to access this notification.',
      );
    }

    return notification;
  }

  @Put(':id/status')
  @Roles(UserRole.PATIENT, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateDto: UpdateNotificationStatusDto,
    @AuthUser() actor: AuthenticatedUser,
  ): Promise<NotificationEntity> {
    const notification = await this.queryService.findOne(id);

    if (
      notification.user_id !== actor.user_id &&
      !PLATFORM_ADMIN_ROLES.has(actor.role)
    ) {
      throw new ForbiddenException(
        'You are not authorized to update this notification.',
      );
    }

    return this.statusService.updateStatus(id, updateDto.status);
  }

  @Put(':id/read')
  @Roles(UserRole.PATIENT, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async markAsRead(
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUser() actor: AuthenticatedUser,
  ): Promise<NotificationEntity> {
    const notification = await this.queryService.findOne(id);

    if (
      notification.user_id !== actor.user_id &&
      !PLATFORM_ADMIN_ROLES.has(actor.role)
    ) {
      throw new ForbiddenException(
        'You are not authorized to mark this notification as read.',
      );
    }

    return this.statusService.markAsRead(id);
  }
}
