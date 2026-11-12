import { Controller, Get, Put, Body, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';

import { NotificationPreferencesService } from '../services/notificationPreferences.service';

import { UpdateNotificationPreferencesDto } from '../dto/update-notification-preferences.dto';

import { NotificationPreferences } from '../../../entities/notification/notification-preferences.entity';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

@ApiTags('notification')
@Controller('notifications/preferences')
@UseGuards(JwtAccessGuard, RolesGuard)
export class NotificationPreferencesController {
  constructor(
    private readonly preferencesService: NotificationPreferencesService,
  ) {}

  @ApiBearerAuth('bearer')
  @Get('me')
  @Roles(UserRole.PATIENT, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async getMyPreferences(
    @AuthUser() actor: AuthenticatedUser,
  ): Promise<NotificationPreferences> {
    return this.preferencesService.getUserPreferences(actor.user_id);
  }

  @ApiBearerAuth('bearer')
  @Put('me')
  @Roles(UserRole.PATIENT, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  async updateMyPreferences(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: UpdateNotificationPreferencesDto,
  ): Promise<NotificationPreferences> {
    return this.preferencesService.updateNotificationPreferences(
      actor.user_id,
      dto,
    );
  }
}
