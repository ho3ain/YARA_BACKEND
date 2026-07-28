import { Controller, Get, Put, Body, UseGuards, Req } from '@nestjs/common';

import { NotificationPreferencesService } from '../services/notificationPreferences.service';

import { UpdateNotificationPreferencesDto } from '../dto/update-notification-preferences.dto';

import { NotificationPreferences } from '../../../entities/notification/notification-preferences.entity';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';

@Controller('notifications/preferences')
@UseGuards(JwtAccessGuard, RolesGuard)
export class NotificationPreferencesController {
  constructor(
    private readonly preferencesService: NotificationPreferencesService,
  ) {}

  @Get('me')
  @Roles(UserRole.PATIENT, UserRole.ADMIN)
  async getMyPreferences(@Req() req): Promise<NotificationPreferences> {
    return this.preferencesService.getUserPreferences(req.user.user_id);
  }

  @Put('me')
  @Roles(UserRole.PATIENT, UserRole.ADMIN)
  async updateMyPreferences(
    @Req() req,
    @Body() dto: UpdateNotificationPreferencesDto,
  ): Promise<NotificationPreferences> {
    return this.preferencesService.updateNotificationPreferences(
      req.user.user_id,
      dto,
    );
  }
}
