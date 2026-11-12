import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';

import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import {
  PermissionGuard,
  PERMISSION_DENIED_CODE,
} from '../../auth/guards/permission.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';

import { DoctorPatientsService } from '../services/doctorPatients.service';

/**
 * OPS-081 — the relationship-scoped «My Patients» surface.
 *
 * Authorization is THREE server-side layers deep — none of them client
 * supplied:
 *   1. JWT + @Roles(doctor): the actor IS a doctor account;
 *   2. @Permissions('doctor.patients.view'): the doctor is currently enabled
 *      for the workspace (PermissionGuard re-resolves grants PER REQUEST —
 *      suspension applies to the next call, no logout needed);
 *   3. The service matches ONLY live `connections` rows
 *      (type='doctor', acceptor=actor, target=patient, active) — the
 *      relationship is the object-level boundary, revocation is immediate.
 *
 * A patient_id path parameter identifies WHICH patient is requested, never
 * WHO grants access. There is no doctor_id parameter anywhere.
 */
@ApiTags('doctor')
@ApiBearerAuth()
@Controller('doctor/patients')
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  RolesGuard,
  PermissionGuard,
)
@Roles(UserRole.DOCTOR)
@Permissions('doctor.patients.view')
export class DoctorPatientsController {
  constructor(private readonly patients: DoctorPatientsService) {}

  @Get()
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiOkResponse({
    description:
      'Relationship-scoped patient list (L0 identity + relationship metadata). Patients appear ONLY through an ACTIVE doctor connection of the current actor.',
  })
  list(
    @AuthUser() actor: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.patients.listMyPatients(
      actor,
      Number(page) || 1,
      Number(limit) || 20,
    );
  }

  @Get(':patientId/overview')
  @ApiOkResponse({
    description:
      'Minimum-projection patient overview (L0 identity + relationship + one L1 aggregate). Decided by HealthAccessPolicy with the doctor connection type pinned; every decision (allow AND deny) writes a health.view audit row. Denials are 403 HEALTH_ACCESS_DENIED.',
  })
  overview(
    @AuthUser() actor: AuthenticatedUser,
    @Param('patientId', ParseUUIDPipe) patientId: string,
  ) {
    return this.patients.getPatientOverview(actor, patientId);
  }
}

export { PERMISSION_DENIED_CODE };
