import { Controller, Post, Body, UseGuards } from '@nestjs/common';

import { NotificationCreatorService } from '../services/notificationCreator.service';
import { CreateNotificationDto } from '../dto/create-notification.dto';

import { Notification } from '../../../entities/notification/notification.entity';

import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';

@ApiTags('notifications')
@Controller('notifications')
@UseGuards(JwtAccessGuard, RolesGuard)
export class NotificationAdminController {
  constructor(private readonly creatorService: NotificationCreatorService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new notification manually (Admin only)' })
  @ApiResponse({
    status: 201,
    type: [Notification],
  })
  @Roles(UserRole.ADMIN)
  async create(
    @Body() createNotificationDto: CreateNotificationDto,
  ): Promise<Notification[]> {
    return this.creatorService.create(createNotificationDto);
  }
}
