import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import { ProfessionalOwnerSurface } from '../../security/decorators/professional-owner-surface.decorator';
import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

import { PharmacistProfileService } from '../services/pharmacistProfile.service';
import { UserPreferencesService } from '../services/userSettings.service';
import { UpdatePharmacistProfileDto } from '../dto/update-pharmacist-profile.dto';
import { UpdateNotificationPreferencesDto } from '../../notification/dto/update-notification-preferences.dto';

@ApiTags('pharmacist-profile')
@ApiBearerAuth()
@Controller('pharmacist/profile') // مسیر اصلاح شده برای داروساز
@UseGuards(JwtAccessGuard, ProfessionalAuthorityGuard, RolesGuard)
@Roles('pharmacist')
@ProfessionalOwnerSurface()
export class PharmacistProfileController {
  constructor(
    private readonly pharmacistService: PharmacistProfileService,
    private readonly preferencesService: UserPreferencesService,
  ) {}

  @ApiBearerAuth('bearer')
  @Get('me')
  getPharmacistMe(@AuthUser() user: AuthenticatedUser) {
    return this.pharmacistService.getPharmacistMe(user.user_id);
  }

  @ApiBearerAuth('bearer')
  @Patch('me')
  updatePharmacistMe(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: UpdatePharmacistProfileDto,
  ) {
    return this.pharmacistService.updatePharmacistMe(user.user_id, dto);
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
