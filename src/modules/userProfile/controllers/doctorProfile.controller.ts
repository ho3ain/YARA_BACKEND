import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import { ProfessionalOwnerSurface } from '../../security/decorators/professional-owner-surface.decorator';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { AuthUser } from '../../auth/decorators/user.decorator';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

import { UpdateDoctorProfileDto } from '../dto/update-doctor-profile.dto';
import { DoctorProfileService } from '../services/doctorProfile.service';

/**
 * OPS-013 — the doctor professional profile surface (`doctor/profile`),
 * structurally the mirror of `pharmacist/profile` (GET me / PATCH me).
 *
 * Object-level rule (roadmap): a doctor edits ONLY their own profile; another
 * doctor's profile is reachable exclusively through the admin routes, gated
 * by the `users.manage` permission. The class gate is
 * `@Roles(doctor)` + `doctor.profile.manage` (seeded to doctor by the data
 * migration); the admin routes override both at method level.
 */
@ApiTags('doctor-profile')
@ApiBearerAuth()
@Controller('doctor/profile')
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  RolesGuard,
  PermissionGuard,
)
@Roles(UserRole.DOCTOR)
@Permissions('doctor.profile.manage')
@ProfessionalOwnerSurface()
export class DoctorProfileController {
  constructor(private readonly doctorService: DoctorProfileService) {}

  @ApiBearerAuth('bearer')
  @Get('me')
  getDoctorMe(@AuthUser() user: AuthenticatedUser) {
    return this.doctorService.getDoctorMe(user.user_id);
  }

  @ApiBearerAuth('bearer')
  @Patch('me')
  updateDoctorMe(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: UpdateDoctorProfileDto,
  ) {
    return this.doctorService.updateDoctorMe(user, dto);
  }

  /** Admin views a specific doctor's profile (object-level: users.manage). */
  @ApiBearerAuth('bearer')
  @Roles(UserRole.ADMIN)
  @Permissions('users.manage')
  @Get(':user_id')
  getDoctorForAdmin(@Param('user_id', ParseUUIDPipe) targetUserId: string) {
    return this.doctorService.getDoctorProfileForAdmin(targetUserId);
  }

  /** Admin edits a specific doctor's profile (object-level: users.manage). */
  @ApiBearerAuth('bearer')
  @Roles(UserRole.ADMIN)
  @Permissions('users.manage')
  @Patch(':user_id')
  updateDoctorForAdmin(
    @Param('user_id', ParseUUIDPipe) targetUserId: string,
    @Body() dto: UpdateDoctorProfileDto,
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.doctorService.updateDoctorProfileForAdmin(
      actor,
      targetUserId,
      dto,
    );
  }
}
