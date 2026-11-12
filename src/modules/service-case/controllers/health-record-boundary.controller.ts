import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import { CaseConsentGuard } from '../guards/case-consent.guard';
import {
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  ALL_ACTORS,
  OutOfScopeBaseController,
} from './out-of-scope-base.controller';
import {
  CapabilityGuardService,
  HealthRecordBoundaryService,
} from '../services/capability-guard.service';

/**
 * D-10: there is intentionally NO Health Record API or clinical model. These
 * routes exist only to return a stable, audited 501 for every actor. No record
 * is read, created, inferred or returned.
 */
@ApiTags('pharmacist-services-out-of-scope')
@ApiBearerAuth('bearer')
@ApiResponse({ status: 501, description: 'CAPABILITY_OUT_OF_SCOPE' })
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  CaseConsentGuard,
  PermissionGuard,
  RolesGuard,
)
@Roles(...ALL_ACTORS)
@Controller('service-cases')
export class HealthRecordBoundaryController extends OutOfScopeBaseController {
  constructor(
    capabilities: CapabilityGuardService,
    healthRecords: HealthRecordBoundaryService,
  ) {
    super(capabilities, healthRecords);
  }

  @Get(':id/health-records')
  @ApiOperation({ summary: 'Denied: Health Record list is out of scope' })
  async list(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-request-id') correlationId?: string,
  ) {
    return this.healthRecords.assertNoHealthRecordAccess(
      actor,
      this.context(id, correlationId, 'health_record_api'),
    );
  }

  @Get(':id/health-records/:recordId')
  @ApiOperation({ summary: 'Denied: Health Record detail is out of scope' })
  async detail(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-request-id') correlationId?: string,
  ) {
    return this.healthRecords.assertNoHealthRecordAccess(
      actor,
      this.context(id, correlationId, 'health_record_api'),
    );
  }

  @Post(':id/health-records')
  @ApiOperation({ summary: 'Denied: Health Record write is out of scope' })
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-request-id') correlationId?: string,
  ) {
    return this.healthRecords.assertNoHealthRecordAccess(
      actor,
      this.context(id, correlationId, 'health_record_api'),
    );
  }
}
