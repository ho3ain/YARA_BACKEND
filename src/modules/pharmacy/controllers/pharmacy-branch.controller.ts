import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { PharmacyBranchService } from '../services/pharmacyBranch.service';
import { CreatePharmacyBranchDto } from '../dto/create-branch.dto';

import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';

@ApiTags('pharmacy-branch')
@ApiBearerAuth()
@Controller('pharmacy/branch')
@UseGuards(JwtAccessGuard, ProfessionalAuthorityGuard, RolesGuard)
export class PharmacyBranchController {
  constructor(private readonly branchService: PharmacyBranchService) {}

  /**
   * Create a branch. Only ADMIN or the owning PHARMACIST may create.
   * PHA-003: the branch is scoped to a Pharmacy; cross-pharmacy
   * creation is rejected by the service.
   */
  @ApiBearerAuth('bearer')
  @Post()
  @Roles(UserRole.ADMIN, UserRole.PHARMACIST)
  async createBranch(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreatePharmacyBranchDto,
  ) {
    return this.branchService.createBranch(user.user_id, dto);
  }

  @ApiBearerAuth('bearer')
  @Get('by-pharmacy/:pharmacy_id')
  @Roles(
    UserRole.PATIENT,
    UserRole.PHARMACIST,
    UserRole.ADMIN,
    UserRole.CAREGIVER,
  )
  async listBranchesByPharmacy(
    @AuthUser() user: AuthenticatedUser,
    @Param('pharmacy_id') pharmacyId: string,
  ) {
    void user;
    return this.branchService.listBranchesByPharmacy(pharmacyId);
  }
}
