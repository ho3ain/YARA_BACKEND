import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';

import { PharmacistProfileService } from '../services/pharmacistProfile.service';
import { UserPreferencesService } from '../services/userSettings.service';
import { UpdatePharmacistProfileDto } from '../dto/update-pharmacist-profile.dto';
import { UpdateNotificationPreferencesDto } from '../../notification/dto/update-notification-preferences.dto';

@ApiTags('pharmacist-profile')
@ApiBearerAuth()
@Controller('pharmacist/profile') // مسیر اصلاح شده برای داروساز
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('pharmacist')
export class PharmacistProfileController {
  constructor(
    private readonly pharmacistService: PharmacistProfileService,
    private readonly preferencesService: UserPreferencesService,
  ) {}

  @Get('me')
  getPharmacistMe(@AuthUser() user: any) {
    return this.pharmacistService.getPharmacistMe(user.user_id);
  }

  @Patch('me')
  updatePharmacistMe(
    @AuthUser() user: any,
    @Body() dto: UpdatePharmacistProfileDto,
  ) {
    return this.pharmacistService.updatePharmacistMe(user.user_id, dto);
  }

  @Get('notifications')
  getMyNotificationPreferences(@AuthUser() user: any) {
    return this.preferencesService.getNotificationPreferences(user.user_id);
  }

  @Patch('notifications')
  updateMyNotificationPreferences(
    @AuthUser() user: any,
    @Body() dto: UpdateNotificationPreferencesDto,
  ) {
    return this.preferencesService.updateNotificationPreferences(
      user.user_id,
      dto,
    );
  }
}
