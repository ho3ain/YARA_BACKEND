import {
  Controller,
  Get,
  Post,
  Body,
  UseGuards,
  HttpCode,
} from '@nestjs/common';

import { NotificationCreatorService } from '../services/notificationCreator.service';
import { NotificationChannelStatusService } from '../services/notificationChannelStatus.service';
import { CreateNotificationDto } from '../dto/create-notification.dto';

import { Notification } from '../../../entities/notification/notification.entity';

import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';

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
  constructor(
    private readonly creatorService: NotificationCreatorService,
    private readonly channelStatusService: NotificationChannelStatusService,
  ) {}

  /**
   * OPS-100 — truthful delivery-channel status for the admin surface.
   * Read-only aggregate over the existing attempts/notifications tables plus
   * the deployment's real provider configuration. Unconfigured channels are
   * reported as PROVIDER_NOT_CONFIGURED — never as success counters.
   */
  @ApiBearerAuth('bearer')
  @Get('channel-status')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Per-channel delivery truth: configured provider + outcome aggregates (admin only)',
  })
  @ApiResponse({ status: 200, description: 'Channel status map' })
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async channelStatus() {
    return this.channelStatusService.summary();
  }

  @ApiBearerAuth('bearer')
  @Post()
  @ApiOperation({ summary: 'Create a new notification manually (Admin only)' })
  @ApiResponse({
    status: 201,
    type: [Notification],
  })
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Body() createNotificationDto: CreateNotificationDto,
  ): Promise<Notification[]> {
    // Admin-triggered notifications may have no patient_id; pass through.
    void actor;
    return this.creatorService.create({
      ...createNotificationDto,
    });
  }
}
