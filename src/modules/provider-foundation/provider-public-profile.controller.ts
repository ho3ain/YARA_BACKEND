import { ProfessionalAuthorityGuard } from '../security/guards/professional-authority.guard';
import { ProfessionalOwnerSurface } from '../security/decorators/professional-owner-surface.decorator';
import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAccessGuard } from '../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthUser } from '../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import {
  ProviderPublicDirectoryQueryDto,
  SaveProviderPublicProfileDto,
} from './provider.dto';
import { ProviderPublicProfileService } from './provider-public-profile.service';

@ApiTags('provider-public-profile')
@ApiBearerAuth()
@Controller('provider/public-profile/me')
@UseGuards(
  JwtAccessGuard,
  ProfessionalAuthorityGuard,
  RolesGuard,
  PermissionGuard,
)
@Roles('doctor', 'pharmacist')
@Permissions('provider.public_profile.manage')
@ProfessionalOwnerSurface()
export class ProviderPublicProfileOwnerController {
  constructor(private readonly service: ProviderPublicProfileService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary: 'Read own opt-in public presentation and consent history',
  })
  me(@AuthUser() actor: AuthenticatedUser) {
    return this.service.me(actor);
  }

  @Patch()
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary:
      'Save or publish an opt-in public presentation with CAS and explicit consent',
    description:
      'No idempotency-key replay cache is supported. Explicit expected_version CAS rejects stale or repeated writes with 409. Publication requires current canonical authority, current recorded product policy and explicit owner consent; unpublishing remains available. Only allowlisted public fields are copied.',
  })
  @ApiConflictResponse({
    description:
      'Stale version, missing current authority or missing current policy.',
  })
  save(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: SaveProviderPublicProfileDto,
  ) {
    return this.service.save(actor, dto);
  }
}

@ApiTags('provider-public-profile')
@Controller('public/providers')
export class ProviderPublicDirectoryController {
  constructor(private readonly service: ProviderPublicProfileService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'List opted-in current professional profiles from canonical authority',
    description:
      'No private evidence, license identifiers, contact details, review notes or health-data targeting. Every item is rechecked against current eligibility on read; suspended or revoked profiles disappear.',
  })
  @ApiOkResponse({ description: 'Allowlisted public professional projections' })
  directory(@Query() query: ProviderPublicDirectoryQueryDto) {
    return this.service.directory(query);
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'Read one opted-in current professional profile with claim provenance',
  })
  detail(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.publicProfile(id);
  }
}
