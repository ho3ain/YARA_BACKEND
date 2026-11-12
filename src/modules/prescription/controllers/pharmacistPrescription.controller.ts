import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { PrescriptionManagementService } from '../services/prescriptionManagement.service';
import { CreatePrescriptionDto } from '../dto/create-prescription.dto';
import { SearchPrescriptionsDto } from '../dto/search-prescription.dto';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

@ApiTags('prescription')
@ApiBearerAuth('bearer')
@Controller('pharmacist/prescriptions')
@UseGuards(JwtAuthGuard, ProfessionalAuthorityGuard, RolesGuard)
@Roles('pharmacist')
export class PharmacistPrescriptionController {
  constructor(
    private readonly prescriptionService: PrescriptionManagementService,
  ) {}

  @Post()
  createPrescription(
    @AuthUser() actor: AuthenticatedUser,
    @Body(new ValidationPipe({ whitelist: true, transform: true }))
    dto: CreatePrescriptionDto,
  ) {
    return this.prescriptionService.createPrescription(actor.user_id, dto);
  }

  @Get('search')
  searchPharmacistPrescriptions(
    @AuthUser() actor: AuthenticatedUser,
    @Query(new ValidationPipe({ whitelist: true, transform: true }))
    dto: SearchPrescriptionsDto,
  ) {
    return this.prescriptionService.searchPharmacistPrescriptions(
      actor.user_id,
      dto,
    );
  }

  /**
   * Phase-2 scoped detail (GET /pharmacist/prescriptions/:id).
   * Reuses the canonical creator-scoped loader — a prescription that is not
   * this pharmacist's is a 404 (no IDOR, no existence leakage). Registered
   * AFTER 'search' so the literal route wins.
   */
  @Get(':id')
  getPharmacistPrescription(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.prescriptionService.getPharmacistPrescriptionOrFail(
      id,
      actor.user_id,
    );
  }
}
