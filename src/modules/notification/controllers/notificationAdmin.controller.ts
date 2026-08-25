import { Controller, Post, Body, UseGuards } from '@nestjs/common';

import { NotificationCreatorService } from '../services/notificationCreator.service';
import { CreateNotificationDto } from '../dto/create-notification.dto';

import { Notification } from '../../../entities/notification/notification.entity';

import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

@ApiTags('notifications-admin')
@ApiBearerAuth()
@Controller('admin/notifications')
@UseGuards(JwtAccessGuard, RolesGuard)
export class NotificationAdminController {
  constructor(private readonly creatorService: NotificationCreatorService) {}

  @ApiBearerAuth('bearer')
  @Post()
  @ApiOperation({ summary: 'Create a new notification manually (Admin only)' })
  @ApiResponse({
    status: 201,
    type: [Notification],
  })
  @Roles(UserRole.ADMIN)
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Body() createNotificationDto: CreateNotificationDto,
  ): Promise<Notification[]> {
    // Admin-triggered notifications may have no patient_id; pass through.
    void actor;
    return this.creatorService.create({
      ...createNotificationDto,
    } as any);
  }
}
