import {
  Controller,
  Get,
  Param,
  Put,
  Query,
  Body,
  UseGuards,
  ForbiddenException,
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
  @Roles(UserRole.PATIENT, UserRole.SUPPORT, UserRole.ADMIN)
  async getUnreadCount(@AuthUser() actor: AuthenticatedUser) {
    return this.queryService.getUnreadCount(actor.user_id);
  }

  @ApiBearerAuth('bearer')
  @Get()
  @Roles(UserRole.PATIENT, UserRole.SUPPORT, UserRole.ADMIN)
  async findAll(
    @Query() filterDto: FilterNotificationDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    if (actor.role !== UserRole.ADMIN) {
      filterDto.user_id = actor.user_id;
    }

    return this.queryService.findAll(filterDto);
  }

  @Get(':id')
  @Roles(UserRole.PATIENT, UserRole.ADMIN)
  async findOne(
    @Param('id') id: string,
    @AuthUser() actor: AuthenticatedUser,
  ): Promise<NotificationEntity> {
    const notification = await this.queryService.findOne(id);

    if (
      notification.user_id !== actor.user_id &&
      actor.role !== UserRole.ADMIN
    ) {
      throw new ForbiddenException(
        'You are not authorized to access this notification.',
      );
    }

    return notification;
  }

  @Put(':id/status')
  @Roles(UserRole.PATIENT, UserRole.ADMIN)
  async updateStatus(
    @Param('id') id: string,
    @Body() updateDto: UpdateNotificationStatusDto,
    @AuthUser() actor: AuthenticatedUser,
  ): Promise<NotificationEntity> {
    const notification = await this.queryService.findOne(id);

    if (
      notification.user_id !== actor.user_id &&
      actor.role !== UserRole.ADMIN
    ) {
      throw new ForbiddenException(
        'You are not authorized to update this notification.',
      );
    }

    return this.statusService.updateStatus(id, updateDto.status);
  }

  @Put(':id/read')
  @Roles(UserRole.PATIENT, UserRole.ADMIN)
  async markAsRead(
    @Param('id') id: string,
    @AuthUser() actor: AuthenticatedUser,
  ): Promise<NotificationEntity> {
    const notification = await this.queryService.findOne(id);

    if (
      notification.user_id !== actor.user_id &&
      actor.role !== UserRole.ADMIN
    ) {
      throw new ForbiddenException(
        'You are not authorized to mark this notification as read.',
      );
    }

    return this.statusService.markAsRead(id);
  }
}
