import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAccessGuard } from '../auth/guards/jwt-access.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../auth/enums/user-role.enum';
import { AuthUser } from '../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { ProviderGovernanceService } from './provider-governance.service';
import {
  AuthorizeProviderScopeDto,
  CreateProfessionDto,
  SubmitProviderLicenseDto,
  SubmitProviderQualificationDto,
  VerifyProviderLicenseDto,
  VerifyProviderQualificationDto,
} from './provider-governance.dto';

@ApiTags('provider-governance')
@ApiBearerAuth('bearer')
@Controller('provider/governance')
@UseGuards(JwtAccessGuard, PermissionGuard, RolesGuard)
export class ProviderGovernanceController {
  constructor(private readonly governanceService: ProviderGovernanceService) {}

  @Get('professions')
  @ApiOperation({ summary: 'List all active healthcare professions' })
  async listProfessions() {
    return this.governanceService.listProfessions();
  }

  @Post('professions')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Permissions('provider.catalog.manage')
  @ApiOperation({ summary: 'Admin create new healthcare profession' })
  async createProfession(@Body() dto: CreateProfessionDto) {
    return this.governanceService.createProfession(dto);
  }

  @Post('licenses')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST, UserRole.ADMIN)
  @ApiOperation({ summary: 'Submit provider official license' })
  async submitLicense(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: SubmitProviderLicenseDto,
  ) {
    return this.governanceService.submitLicense(user.user_id, dto);
  }

  @Get('licenses/me')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST, UserRole.ADMIN)
  @ApiOperation({ summary: 'Get current provider licenses' })
  async getMyLicenses(@AuthUser() user: AuthenticatedUser) {
    return this.governanceService.getLicensesByUser(user.user_id);
  }

  @Patch('licenses/:id/verify')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Permissions('provider.catalog.manage')
  @ApiOperation({ summary: 'Admin verify or reject provider license' })
  async verifyLicense(
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUser() admin: AuthenticatedUser,
    @Body() dto: VerifyProviderLicenseDto,
  ) {
    return this.governanceService.verifyLicense(id, admin.user_id, dto);
  }

  @Post('qualifications')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST, UserRole.ADMIN)
  @ApiOperation({ summary: 'Submit provider clinical qualification / fellowship' })
  async submitQualification(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: SubmitProviderQualificationDto,
  ) {
    return this.governanceService.submitQualification(user.user_id, dto);
  }

  @Get('qualifications/me')
  @Roles(UserRole.DOCTOR, UserRole.PHARMACIST, UserRole.ADMIN)
  @ApiOperation({ summary: 'Get current provider qualifications' })
  async getMyQualifications(@AuthUser() user: AuthenticatedUser) {
    return this.governanceService.getQualificationsByUser(user.user_id);
  }

  @Patch('qualifications/:id/verify')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Permissions('provider.catalog.manage')
  @ApiOperation({ summary: 'Admin verify or reject provider qualification' })
  async verifyQualification(
    @Param('id', ParseUUIDPipe) id: string,
    @AuthUser() admin: AuthenticatedUser,
    @Body() dto: VerifyProviderQualificationDto,
  ) {
    return this.governanceService.verifyQualification(id, admin.user_id, dto);
  }

  @Post('scopes/authorize')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @Permissions('provider.catalog.manage')
  @ApiOperation({ summary: 'Admin grant explicit scope authorization for intervention' })
  async authorizeScope(
    @AuthUser() admin: AuthenticatedUser,
    @Body() dto: AuthorizeProviderScopeDto,
  ) {
    return this.governanceService.authorizeScope(admin.user_id, dto);
  }

  @Get('providers/:userId/credentials')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.DOCTOR, UserRole.PHARMACIST)
  @ApiOperation({ summary: 'Get complete verified credentials and scope of practice' })
  async getProviderCredentials(@Param('userId', ParseUUIDPipe) userId: string) {
    return this.governanceService.getFullProviderCredentials(userId);
  }
}
