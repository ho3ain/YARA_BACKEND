import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

import { CaregiverService } from '../services/caregiver.service';
import { UserPreferencesService } from '../services/userSettings.service';
import { UpdateCaregiverProfileDto } from '../dto/update-caregiver-profile.dto';
import { UpdateNotificationPreferencesDto } from '../../notification/dto/update-notification-preferences.dto';

@ApiTags('caregiver-profile')
@ApiBearerAuth()
@Controller('caregiver/profile')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('caregiver')
export class CaregiverProfileController {
  constructor(
    private readonly caregiverService: CaregiverService,
    private readonly preferencesService: UserPreferencesService,
  ) {}

  @ApiBearerAuth('bearer')
  @Get('me')
  getCaregiverMe(@AuthUser() user: AuthenticatedUser) {
    return this.caregiverService.getCaregiverMe(user.user_id);
  }

  @ApiBearerAuth('bearer')
  @Patch('me')
  updateCaregiverMe(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: UpdateCaregiverProfileDto,
  ) {
    return this.caregiverService.updateCaregiverMe(user.user_id, dto);
  }

  @Post('invite/accept')
  acceptInvite(
    @AuthUser() user: AuthenticatedUser,
    @Query('token') token: string,
  ) {
    return this.caregiverService.acceptCaregiverInvite(token, user.user_id);
  }

  @Get('notifications')
  getMyNotificationPreferences(@AuthUser() user: AuthenticatedUser) {
    return this.preferencesService.getNotificationPreferences(user.user_id);
  }

  @Patch('notifications')
  updateMyNotificationPreferences(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: UpdateNotificationPreferencesDto,
  ) {
    return this.preferencesService.updateNotificationPreferences(
      user.user_id,
      dto,
    );
  }
}
