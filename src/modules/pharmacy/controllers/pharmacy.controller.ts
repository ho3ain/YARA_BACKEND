import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { PharmacyManagementService } from '../services/pharmacyManagement.service';

import { CreatePharmacyDto } from '../dto/create-pharmacy.dto';
import { UpdatePharmacyDto } from '../dto/update-pharmacy.dto';
import { ListPharmaciesQueryDto } from '../dto/list-pharmacies-query.dto';

import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';

@ApiTags('pharmacy')
@ApiBearerAuth()
@Controller('pharmacy')
@UseGuards(JwtAccessGuard, ProfessionalAuthorityGuard, RolesGuard)
export class PharmacyController {
  constructor(private readonly pharmacyService: PharmacyManagementService) {}

  /**
   * Create a pharmacy. Only ADMIN or PHARMACIST may create. The
   * canonical owner identity is `Pharmacist.pharmacist_id` (PHA-001).
   */
  @ApiBearerAuth('bearer')
  @Post()
  @Roles(UserRole.ADMIN, UserRole.PHARMACIST)
  async createPharmacy(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreatePharmacyDto,
  ) {
    return this.pharmacyService.createPharmacy(user.user_id, dto);
  }

  @ApiBearerAuth('bearer')
  @Patch(':pharmacy_id')
  @Roles(UserRole.ADMIN, UserRole.PHARMACIST)
  async updatePharmacy(
    @AuthUser() user: AuthenticatedUser,
    @Param('pharmacy_id') pharmacyId: string,
    @Body() dto: UpdatePharmacyDto,
  ) {
    return this.pharmacyService.updatePharmacy(user.user_id, pharmacyId, dto);
  }

  /**
   * The actor's CURRENT pharmacy — SERVER-DERIVED scope (PHR Phase-3).
   * Resolved through membership/ownership by PharmacistContextService;
   * a client pharmacy id is never an input. 404 PHARMACY_NOT_FOUND when
   * the account has no resolvable pharmacy (the panel's honest empty
   * state). `GET /pharmacy` (the open search list) must never be used
   * as an identity source.
   */
  @ApiBearerAuth('bearer')
  @Get('me')
  @Roles(UserRole.ADMIN, UserRole.PHARMACIST)
  async myPharmacy(@AuthUser() user: AuthenticatedUser) {
    return this.pharmacyService.getMyPharmacy(user.user_id);
  }

  /**
   * List pharmacies. The list is open to any authenticated user
   * (e.g. for patient-side search). Sensitive details are not
   * exposed through this endpoint.
   */
  @Get()
  @Roles(
    UserRole.PATIENT,
    UserRole.PHARMACIST,
    UserRole.ADMIN,
    UserRole.CAREGIVER,
  )
  async list(@Query() query: ListPharmaciesQueryDto) {
    return this.pharmacyService.listPharmacies(
      query.search,
      query.is_active,
      query.page,
      query.limit,
    );
  }
}
