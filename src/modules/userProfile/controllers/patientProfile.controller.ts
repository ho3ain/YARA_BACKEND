import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  Param,
  UseGuards,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

import { PatientProfileService } from '../services/patientProfile.service';
import { CaregiverService } from '../services/caregiver.service';
import { UserPreferencesService } from '../services/userSettings.service';

import { UpdatePatientProfileDto } from '../dto/update-patient-profile.dto';
import { AddPatientCaregiverDto } from '../dto/add-patient-caregiver.dto';
import { UpdatePatientCaregiverPermissionsDto } from '../dto/update-patient-caregiver-permissions.dto';
import { InviteCaregiverDto } from '../dto/invite-caregiver.dto';
import { UpdateNotificationPreferencesDto } from '../../notification/dto/update-notification-preferences.dto';

@ApiTags('patient-profile')
@ApiBearerAuth()
@Controller('patient/profile')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient')
export class PatientProfileController {
  constructor(
    private readonly patientService: PatientProfileService,
    private readonly caregiverService: CaregiverService,
    private readonly preferencesService: UserPreferencesService,
  ) {}

  @ApiBearerAuth('bearer')
  @Post('me')
  createPatientMe(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: UpdatePatientProfileDto,
  ) {
    return this.patientService.createSelfPatient(user.user_id, dto);
  }

  @ApiBearerAuth('bearer')
  @Get('me')
  getPatientMe(@AuthUser() user: AuthenticatedUser) {
    return this.patientService.getPatientMe(user.user_id);
  }

  // ✅ نسخه Enterprise (با completion)
  @Get('me/with-completion')
  getPatientMeWithCompletion(@AuthUser() user: AuthenticatedUser) {
    return this.patientService.getPatientProfileWithCompletion(user.user_id);
  }

  @Patch('me')
  updatePatientMe(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: UpdatePatientProfileDto,
  ) {
    return this.patientService.updatePatientMe(user.user_id, dto);
  }

  // ✅ Pagination اضافه شد
  @Get('caregivers')
  listCaregivers(
    @AuthUser() user: AuthenticatedUser,
    @Query('page') page = 1,
    @Query('limit') limit = 10,
  ) {
    return this.caregiverService.listPatientCaregivers(
      user.user_id,
      Number(page),
      Number(limit),
    );
  }

  @Post('caregivers')
  addCaregiver(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: AddPatientCaregiverDto,
  ) {
    return this.caregiverService.addPatientCaregiver(
      user.user_id,
      dto.caregiver_id,
      dto.permissions,
    );
  }

  @Patch('caregivers/:caregiverId')
  updateCaregiverPermissions(
    @AuthUser() user: AuthenticatedUser,
    @Param('caregiverId') caregiverId: string,
    @Body() dto: UpdatePatientCaregiverPermissionsDto,
  ) {
    return this.caregiverService.updatePatientCaregiverPermissions(
      user.user_id,
      caregiverId,
      dto.permissions,
    );
  }

  @Delete('caregivers/:caregiverId')
  deleteCaregiver(
    @AuthUser() user: AuthenticatedUser,
    @Param('caregiverId') caregiverId: string,
  ) {
    return this.caregiverService.deletePatientCaregiver(
      user.user_id,
      caregiverId,
    );
  }

  @Post('invite')
  inviteCaregiver(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: InviteCaregiverDto,
  ) {
    return this.caregiverService.inviteCaregiver(
      user.user_id,
      dto.email,
      dto.permissions ?? [],
    );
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
