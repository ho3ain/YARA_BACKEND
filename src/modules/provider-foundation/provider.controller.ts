import { ProfessionalAuthorityGuard } from '../security/guards/professional-authority.guard';
import { ProfessionalOwnerSurface } from '../security/decorators/professional-owner-surface.decorator';
import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiTags,
  ApiOperation,
  ApiHeader,
  ApiBody,
  ApiQuery,
  ApiOkResponse,
  ApiConflictResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { JwtAccessGuard } from '../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthUser } from '../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { imageRevision } from '../public-professionals/professional-media';
import type { ClaimDimension } from './provider.entities';
import { ProviderDelegationService } from './provider-delegation.service';
import { ProviderFoundationService } from './provider.service';
import {
  ProviderReviewDto,
  ProviderActivityDto,
  SaveDelegatedRoleDto,
  AssignDelegatedRoleDto,
  ProviderClaimValidityDto,
  ProviderPolicyRecordDto,
  SaveProviderRequirementDto,
  SaveProviderAuthorizationDto,
  ProviderVersionDto,
  SaveProviderDraftDto,
  SaveProviderCatalogDto,
} from './provider.dto';

@ApiTags('provider-registration')
@ApiBearerAuth()
@Controller('provider-registration/me')
@UseGuards(JwtAccessGuard, ProfessionalAuthorityGuard, RolesGuard)
@Roles('doctor', 'pharmacist')
@ProfessionalOwnerSurface()
export class ProviderRegistrationController {
  constructor(private readonly service: ProviderFoundationService) {}
  @Post()
  @ApiOperation({
    summary:
      'Initialize or resume a private registration for the current canonical professional account',
  })
  @Header('Cache-Control', 'private, no-store')
  initialize(@AuthUser() actor: AuthenticatedUser) {
    return this.service.initialize(actor);
  }
  @Get()
  @ApiOperation({
    summary:
      'Read own draft, revision, private document metadata and review history',
  })
  @Header('Cache-Control', 'private, no-store')
  me(@AuthUser() actor: AuthenticatedUser) {
    return this.service.me(actor);
  }
  @Patch()
  @ApiOperation({
    summary: 'Save an editable private draft using compare-and-swap version',
  })
  @ApiConflictResponse({
    description:
      'Stale version or application not editable; reload before retrying.',
  })
  @Header('Cache-Control', 'private, no-store')
  save(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: SaveProviderDraftDto,
  ) {
    return this.service.save(actor, dto);
  }
  @Post('submit')
  @ApiOperation({
    summary:
      'Submit a new immutable evidence revision without granting professional authority',
  })
  @ApiConflictResponse({
    description:
      'Stale version, duplicate identity or non-editable application.',
  })
  @Header('Cache-Control', 'private, no-store')
  submit(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: ProviderVersionDto,
  ) {
    return this.service.submit(actor, dto.expected_version);
  }
  @Post('documents/:dimension')
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Sanitize and encrypt a private evidence image without cropping document edges',
  })
  @ApiHeader({
    name: 'If-Match',
    required: true,
    schema: { type: 'integer', minimum: 0 },
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description:
            'PNG/JPEG/WebP only, max 3 MiB; re-encoded to WebP with metadata stripped. PDF/SVG and animated files are not accepted.',
        },
      },
    },
  })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 3 * 1024 * 1024, files: 1, fields: 0 },
    }),
  )
  upload(
    @AuthUser() actor: AuthenticatedUser,
    @Param('dimension') dimension: ClaimDimension,
    @Headers('if-match') version: string | undefined,
    @UploadedFile() file: { buffer: Buffer; mimetype: string } | undefined,
  ) {
    return this.service.upload(actor, dimension, imageRevision(version), file);
  }
  @Get('documents/:id/content')
  @ApiOperation({
    summary: 'Read an owned private sanitized document; no-store and audited',
  })
  @ApiOkResponse({
    description: 'Private sanitized WebP bytes',
    content: { 'image/webp': { schema: { type: 'string', format: 'binary' } } },
  })
  @Header('Cache-Control', 'private, no-store')
  async document(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const bytes = await this.service.document(actor, id);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.type('image/webp').send(bytes);
  }
}

@ApiTags('provider-review')
@ApiBearerAuth()
@Controller('admin/provider-reviews')
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  RolesGuard,
  PermissionGuard,
)
@Permissions('provider.review.read')
@Roles('admin', 'super_admin', 'support')
export class ProviderReviewController {
  constructor(private readonly service: ProviderFoundationService) {}
  @Get('policies')
  @Header('Cache-Control', 'private, no-store')
  policies(@AuthUser() actor: AuthenticatedUser) {
    return this.service.policies(actor);
  }
  @Post('policies')
  @Permissions('provider.review.approve')
  @Header('Cache-Control', 'private, no-store')
  recordPolicies(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: ProviderPolicyRecordDto,
  ) {
    return this.service.recordPolicies(actor, dto.approval_reference);
  }
  @Patch('claims/:id/validity')
  @Permissions('provider.review.approve')
  @Header('Cache-Control', 'private, no-store')
  validity(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ProviderClaimValidityDto,
  ) {
    return this.service.claimValidity(actor, id, dto);
  }
  // Permissions are re-read from canonical auth tables INSIDE each operation
  // transaction, including document access; JWT role is only entry filtering.
  @Get()
  @ApiOperation({
    summary:
      'Read a permission-scoped paginated professional application queue',
  })
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1 })
  @ApiQuery({
    name: 'provider_type',
    required: false,
    enum: ['doctor', 'pharmacist'],
  })
  @ApiQuery({
    name: 'state',
    required: false,
    enum: [
      'DRAFT',
      'SUBMITTED',
      'REVIEW_QUEUE',
      'UNDER_REVIEW',
      'APPROVED',
      'NEEDS_CORRECTION',
      'REJECTED',
      'ESCALATED',
    ],
  })
  @ApiQuery({
    name: 'eligibility_status',
    required: false,
    enum: ['active', 'suspended', 'revoked'],
  })
  @Header('Cache-Control', 'private, no-store')
  queue(
    @AuthUser() actor: AuthenticatedUser,
    @Query('page') page?: string,
    @Query('provider_type') providerType?: string,
    @Query('state') state?: string,
    @Query('eligibility_status') eligibilityStatus?: string,
  ) {
    return this.service.queue(actor, Number(page) || 1, {
      provider_type: providerType,
      state,
      eligibility_status: eligibilityStatus,
    });
  }
  @Get('documents/:id')
  @ApiOperation({
    summary:
      'Read a private document using independently checked document permission',
  })
  @ApiOkResponse({
    description: 'Private sanitized WebP bytes',
    content: { 'image/webp': { schema: { type: 'string', format: 'binary' } } },
  })
  @Permissions('provider.document.read')
  @Header('Cache-Control', 'private, no-store')
  async document(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const bytes = await this.service.document(actor, id, true);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.type('image/webp').send(bytes);
  }
  @Get(':id')
  @ApiOperation({
    summary:
      'Read the immutable submitted revision and attributable review history',
  })
  @Header('Cache-Control', 'private, no-store')
  detail(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.reviewDetail(actor, id);
  }
  @Post(':id/decisions')
  @ApiOperation({
    summary:
      'Record an attributable review decision with explicit per-claim validity and neutral status notification atomically',
  })
  @ApiConflictResponse({
    description:
      'Stale version, invalid transition, missing current evidence or unrecorded policy.',
  })
  @Permissions('provider.review.work')
  @Header('Cache-Control', 'private, no-store')
  review(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ProviderReviewDto,
  ) {
    return this.service.review(actor, id, dto);
  }
}

@ApiTags('provider-catalog')
@ApiBearerAuth()
@Controller('admin/provider-catalog')
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  RolesGuard,
  PermissionGuard,
)
@Roles('admin', 'super_admin', 'support')
@Permissions('provider.catalog.manage')
export class ProviderCatalogController {
  constructor(private readonly service: ProviderFoundationService) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary:
      'Read a paginated administrative catalog including drafts; no implied verification',
  })
  @ApiQuery({ name: 'page', required: false, type: Number, minimum: 1 })
  list(@AuthUser() actor: AuthenticatedUser, @Query('page') page?: string) {
    return this.service.catalogQueue(actor, Number(page) || 1);
  }
  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary:
      'Read current reference and immutable version/source/reason history',
  })
  detail(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.catalogHistory(actor, id);
  }
  @Post()
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary:
      'Create a sourced inactive/draft reference; expected_version must be zero',
  })
  create(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: SaveProviderCatalogDto,
  ) {
    return this.service.saveCatalog(actor, dto);
  }
  @Patch(':id')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary:
      'CAS edit or deactivate a reference with atomic immutable revision and audit',
  })
  update(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveProviderCatalogDto,
  ) {
    return this.service.saveCatalog(actor, dto, id);
  }
}

@ApiTags('provider-services')
@ApiBearerAuth()
@Controller('admin/provider-services')
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  RolesGuard,
  PermissionGuard,
)
@Roles('admin', 'super_admin', 'support')
export class ProviderServicesController {
  constructor(private readonly service: ProviderFoundationService) {}
  @Get('requirements')
  @Permissions('provider.catalog.manage')
  @Header('Cache-Control', 'private, no-store')
  requirements(@AuthUser() actor: AuthenticatedUser) {
    return this.service.requirements(actor);
  }
  @Get('requirements/:id')
  @Permissions('provider.catalog.manage')
  @Header('Cache-Control', 'private, no-store')
  requirementHistory(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.requirementHistory(actor, id);
  }
  @Post('requirements')
  @Permissions('provider.catalog.manage')
  @Header('Cache-Control', 'private, no-store')
  createRequirement(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: SaveProviderRequirementDto,
  ) {
    return this.service.saveRequirement(actor, dto);
  }
  @Patch('requirements/:id')
  @Permissions('provider.catalog.manage')
  @Header('Cache-Control', 'private, no-store')
  updateRequirement(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveProviderRequirementDto,
  ) {
    return this.service.saveRequirement(actor, dto, id);
  }
  @Get('authorizations/:id')
  @Permissions('provider.authorization.manage')
  @Header('Cache-Control', 'private, no-store')
  authorizations(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.authorizations(actor, id);
  }
  @Post('authorizations/:id')
  @Permissions('provider.authorization.manage')
  @Header('Cache-Control', 'private, no-store')
  saveAuthorization(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveProviderAuthorizationDto,
  ) {
    return this.service.saveAuthorization(actor, id, dto);
  }
}

@ApiTags('provider-activity')
@ApiBearerAuth()
@Controller('admin/provider-activity')
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  RolesGuard,
  PermissionGuard,
)
@Roles('admin', 'super_admin', 'support')
@Permissions('provider.activity.manage')
export class ProviderActivityController {
  constructor(private readonly service: ProviderFoundationService) {}
  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  activity(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.activity(actor, id);
  }
  @Patch(':id')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary: 'Suspend only professional activity; retain account and records',
    description:
      'No idempotency-key cache. Explicit expected_version CAS; stale requests return 409. Reactivation never bypasses current reviewed authority.',
  })
  change(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ProviderActivityDto,
  ) {
    return this.service.setActivity(actor, id, dto);
  }
}

@ApiTags('provider-delegation')
@ApiBearerAuth()
@Controller('admin/provider-roles')
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  RolesGuard,
  PermissionGuard,
)
@Permissions('provider.delegation.manage')
@Roles('super_admin')
export class ProviderDelegationController {
  constructor(private readonly service: ProviderDelegationService) {}
  @Get() @Header('Cache-Control', 'private, no-store') list(
    @AuthUser() actor: AuthenticatedUser,
  ) {
    return this.service.list(actor);
  }
  @Get(':id') @Header('Cache-Control', 'private, no-store') detail(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.detail(actor, id);
  }
  @Post() @Header('Cache-Control', 'private, no-store') create(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: SaveDelegatedRoleDto,
  ) {
    return this.service.save(actor, dto);
  }
  @Patch(':id') @Header('Cache-Control', 'private, no-store') save(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SaveDelegatedRoleDto,
  ) {
    return this.service.save(actor, dto, id);
  }
  @Post(':id/memberships') @Header('Cache-Control', 'private, no-store') assign(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignDelegatedRoleDto,
  ) {
    return this.service.assign(actor, id, dto);
  }
}

@ApiTags('provider-catalog')
@ApiBearerAuth()
@Controller('provider/catalog')
@UseGuards(JwtAccessGuard, ProfessionalAuthorityGuard, RolesGuard)
@Roles('doctor', 'pharmacist')
@ProfessionalOwnerSurface()
export class ProviderApplicantCatalogController {
  constructor(private readonly service: ProviderFoundationService) {}
  @Get('active')
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary:
      'Read only active, sourced catalog references for the current applicant type',
    description:
      'Drafts and inactive references are never exposed to applicants. This endpoint does not verify any claim.',
  })
  active(@AuthUser() actor: AuthenticatedUser) {
    return this.service.activeCatalog(actor);
  }
}
