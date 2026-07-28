import {
  Controller,
  Get,
  Param,
  Put,
  Query,
  Body,
  UseGuards,
  Req,
  ForbiddenException,
} from '@nestjs/common';

import { NotificationQueryService } from '../services/notificationQuery.service';
import { NotificationStatusService } from '../services/notificationStatus.service';

import { UpdateNotificationStatusDto } from '../dto/update-notification-status.dto';
import { FilterNotificationDto } from '../dto/filter-notification.dto';

import { Notification as NotificationEntity } from '../../../entities/notification/notification.entity';

import { ApiTags } from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';

@ApiTags('notifications')
@Controller('notifications')
@UseGuards(JwtAccessGuard, RolesGuard)
export class NotificationController {
  constructor(
    private readonly queryService: NotificationQueryService,
    private readonly statusService: NotificationStatusService,
  ) {}

  @Get('unread-count')
  @Roles(UserRole.PATIENT, UserRole.ADMIN)
  async getUnreadCount(@Req() req) {
    return this.queryService.getUnreadCount(req.user.user_id);
  }

  @Get()
  @Roles(UserRole.PATIENT, UserRole.ADMIN)
  async findAll(@Query() filterDto: FilterNotificationDto, @Req() req) {
    if (req.user.role !== UserRole.ADMIN) {
      filterDto.user_id = req.user.user_id;
    }

    return this.queryService.findAll(filterDto);
  }

  @Get(':id')
  @Roles(UserRole.PATIENT, UserRole.ADMIN)
  async findOne(
    @Param('id') id: string,
    @Req() req,
  ): Promise<NotificationEntity> {
    const notification = await this.queryService.findOne(id);

    if (
      notification.user_id !== req.user.user_id &&
      req.user.role !== UserRole.ADMIN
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
    @Req() req,
  ): Promise<NotificationEntity> {
    const notification = await this.queryService.findOne(id);

    if (
      notification.user_id !== req.user.user_id &&
      req.user.role !== UserRole.ADMIN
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
    @Req() req,
  ): Promise<NotificationEntity> {
    const notification = await this.queryService.findOne(id);

    if (
      notification.user_id !== req.user.user_id &&
      req.user.role !== UserRole.ADMIN
    ) {
      throw new ForbiddenException(
        'You are not authorized to mark this notification as read.',
      );
    }

    return this.statusService.markAsRead(id);
  }
}
