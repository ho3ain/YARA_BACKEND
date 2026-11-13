import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Permissions } from '../../auth/decorators/permissions.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import { CaseConsentGuard } from '../../service-case/guards/case-consent.guard';
import { parseIdempotencyKey } from '../../service-case/services/helpers';
import {
  CreateDataAccessRequestDto,
  DecideDataAccessRequestDto,
  RevokeDataSharingGrantDto,
} from '../dto/data-sharing.dto';
import { DataSharingService } from '../services/data-sharing.service';

@ApiTags('data-sharing')
@ApiBearerAuth('bearer')
@Controller('service-cases/:case_id/data-sharing')
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  CaseConsentGuard,
  PermissionGuard,
  RolesGuard,
)
@Roles(
  UserRole.PATIENT,
  UserRole.CAREGIVER,
  UserRole.DOCTOR,
  UserRole.PHARMACIST,
)
export class CaseDataSharingController {
  constructor(private readonly service: DataSharingService) {}

  private optionalKey(raw?: string): string | undefined {
    if (raw === undefined) return undefined;
    return parseIdempotencyKey(raw);
  }

  @Get('intake-summary')
  @ApiOperation({
    summary:
      'Read consultation-specific structured Layer-2 intake answers and safety flags (protected by CaseConsentGuard)',
  })
  intakeSummary(
    @AuthUser() actor: AuthenticatedUser,
    @Param('case_id', ParseUUIDPipe) caseId: string,
  ) {
    return this.service.readCaseIntakeSummary(actor, caseId);
  }

  @Get()
  @ApiOperation({
    summary:
      'List consultation-bound data access requests, grants, and audit logs',
  })
  listCaseSharing(
    @AuthUser() actor: AuthenticatedUser,
    @Param('case_id', ParseUUIDPipe) caseId: string,
  ) {
    return this.service.listCaseDataSharing(actor, caseId);
  }

  @Post('requests')
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  @ApiOperation({
    summary:
      'Assigned provider creates an explicit consultation-bound data access request',
  })
  createRequest(
    @AuthUser() actor: AuthenticatedUser,
    @Param('case_id', ParseUUIDPipe) caseId: string,
    @Body() dto: CreateDataAccessRequestDto,
    @Headers('Idempotency-Key') key?: string,
  ) {
    return this.service.createAccessRequest(
      actor,
      caseId,
      dto,
      this.optionalKey(key),
    );
  }

  @Post('requests/:request_id/decide')
  @ApiOperation({
    summary:
      'Patient or legal representative approves, partially approves, or rejects a data access request',
  })
  decideRequest(
    @AuthUser() actor: AuthenticatedUser,
    @Param('case_id', ParseUUIDPipe) caseId: string,
    @Param('request_id', ParseUUIDPipe) requestId: string,
    @Body() dto: DecideDataAccessRequestDto,
  ) {
    return this.service.decideAccessRequest(actor, caseId, requestId, dto);
  }

  @Get('shared/attachments/:attachment_id/signed-url')
  @ApiOperation({
    summary:
      'Provider mints a grant-scoped, scanner-clean signed download URL for a shared case attachment',
  })
  sharedAttachmentSignedUrl(
    @AuthUser() actor: AuthenticatedUser,
    @Param('case_id', ParseUUIDPipe) caseId: string,
    @Param('attachment_id', ParseUUIDPipe) attachmentId: string,
  ) {
    return this.service.getSharedAttachmentSignedUrl(
      actor,
      caseId,
      attachmentId,
    );
  }

  @Get('shared/attachments/:attachment_id/content')
  @ApiOperation({
    summary:
      'Provider downloads encrypted attachment bytes under an active ATTACHMENTS/LAB_RESULTS grant (fail-closed if un-scanned/non-clean)',
  })
  async downloadSharedAttachment(
    @AuthUser() actor: AuthenticatedUser,
    @Param('case_id', ParseUUIDPipe) caseId: string,
    @Param('attachment_id', ParseUUIDPipe) attachmentId: string,
    @Query('token') token: string,
    @Res() res: Response,
  ) {
    if (!token) throw new BadRequestException('ATTACHMENT_TOKEN_REQUIRED');
    const file = await this.service.downloadSharedAttachmentContent(
      actor,
      caseId,
      attachmentId,
      token,
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.bytes);
  }

  @Get('shared/:data_type')
  @ApiOperation({
    summary:
      'Provider reads scoped, read-only clinical/medication/adherence data covered by an active grant',
  })
  readSharedData(
    @AuthUser() actor: AuthenticatedUser,
    @Param('case_id', ParseUUIDPipe) caseId: string,
    @Param('data_type') dataType: string,
  ) {
    return this.service.readSharedClinicalData(actor, caseId, dataType);
  }
}

@ApiTags('data-sharing')
@ApiBearerAuth('bearer')
@Controller('data-sharing')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles(UserRole.PATIENT, UserRole.CAREGIVER)
export class PatientDataSharingController {
  constructor(private readonly service: DataSharingService) {}

  @Get('me')
  @ApiOperation({
    summary:
      'List all data access requests, active/revoked sharing grants, and access audit logs for the current user',
  })
  mySharing(@AuthUser() actor: AuthenticatedUser) {
    return this.service.listPatientGrantsAndLogs(actor);
  }

  @Post('grants/:grant_id/revoke')
  @ApiOperation({
    summary:
      'Immediately revoke an active consultation data sharing grant (takes effect immediately)',
  })
  revokeGrant(
    @AuthUser() actor: AuthenticatedUser,
    @Param('grant_id', ParseUUIDPipe) grantId: string,
    @Body() dto: RevokeDataSharingGrantDto,
  ) {
    return this.service.revokeGrant(actor, grantId, dto);
  }
}

@ApiTags('admin-data-sharing')
@ApiBearerAuth('bearer')
@Controller('admin/data-sharing')
@UseGuards(JwtAccessGuard, PermissionGuard, RolesGuard)
@Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
@Permissions('data_sharing.governance.read')
export class AdminDataSharingController {
  constructor(private readonly service: DataSharingService) {}

  @Get('audit')
  @ApiOperation({
    summary:
      'Inspect data sharing governance metadata, grants, and immutable access logs',
  })
  governanceAudit(
    @AuthUser() actor: AuthenticatedUser,
    @Query('case_id') caseId?: string,
  ) {
    return this.service.listAdminGovernanceAudit(actor, caseId);
  }
}
