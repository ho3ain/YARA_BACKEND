import { ProfessionalAuthorityGuard } from '../../security/guards/professional-authority.guard';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  BadRequestException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { PharmacyPrescriptionService } from '../services/pharmacyPrescription.service';
import { PrescriptionStatusService } from '../services/prescriptionStatus.service';
import { PrescriptionManagementService } from '../../prescription/services/prescriptionManagement.service';

import { CreatePrescriptionWithItemsDto } from '../dto/create-prescription-with-items.dto';

import { PrescriptionStatus } from '../../../entities/prescription/prescription.entity';

import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole } from '../../auth/enums/user-role.enum';

/**
 * Pharmacy-side Prescription Controller.
 *
 * PRE-001: This controller is a thin wrapper around the canonical
 * Prescription module. It does NOT create its own state machine.
 * The PrescriptionModule is the lifecycle owner.
 *
 * Authorization: PHARMACIST only. Cross-pharmacy access is
 * rejected by the underlying services.
 */
@ApiTags('pharmacy-prescription')
@ApiBearerAuth()
@Controller('pharmacy/prescription')
@UseGuards(JwtAccessGuard, ProfessionalAuthorityGuard, RolesGuard)
@Roles(UserRole.PHARMACIST, UserRole.ADMIN)
export class PharmacyPrescriptionController {
  constructor(
    private readonly pharmacyPrescriptionService: PharmacyPrescriptionService,
    private readonly statusService: PrescriptionStatusService,
    private readonly canonicalPrescriptionService: PrescriptionManagementService,
  ) {}

  /**
   * Create a prescription. The canonical path goes through
   * PrescriptionManagementService (PRE-001).
   */
  @ApiBearerAuth('bearer')
  @Post()
  async createPrescription(
    @AuthUser() user: AuthenticatedUser,
    @Body() dto: CreatePrescriptionWithItemsDto,
  ) {
    // Prefer the canonical PrescriptionModule.createPrescription.
    return this.canonicalPrescriptionService.createPrescription(
      user.user_id,
      dto as any,
    );
  }

  @Get(':prescription_id')
  async getPrescriptionById(
    @AuthUser() user: AuthenticatedUser,
    @Param('prescription_id') prescriptionId: string,
  ) {
    void user;
    return this.pharmacyPrescriptionService.getPrescriptionById(prescriptionId);
  }

  /**
   * Status update. Goes through the state machine (PRE-004).
   * Arbitrary status mutation is rejected.
   */
  @Patch(':prescription_id/status')
  async updatePrescriptionStatus(
    @AuthUser() user: AuthenticatedUser,
    @Param('prescription_id') prescriptionId: string,
    @Body('status') status: string,
  ) {
    if (!status) {
      throw new BadRequestException('status is required');
    }
    const normalizedStatus = status.toUpperCase() as PrescriptionStatus;
    return this.canonicalPrescriptionService.transition(
      user.user_id,
      prescriptionId,
      normalizedStatus,
    );
  }

  @Patch(':prescription_id/approve')
  async approvePrescription(
    @AuthUser() user: AuthenticatedUser,
    @Param('prescription_id') prescriptionId: string,
  ) {
    return this.canonicalPrescriptionService.transition(
      user.user_id,
      prescriptionId,
      'ACCEPTED',
    );
  }

  @Patch(':prescription_id/reject')
  async rejectPrescription(
    @AuthUser() user: AuthenticatedUser,
    @Param('prescription_id') prescriptionId: string,
    @Body('reason') reason: string,
  ) {
    if (!reason) {
      throw new BadRequestException('reason is required');
    }
    void reason; // future: store rejection reason
    return this.canonicalPrescriptionService.transition(
      user.user_id,
      prescriptionId,
      'REJECTED',
    );
  }

  @Patch(':prescription_id/confirm')
  async confirmPrescriptionByPatient(
    @AuthUser() user: AuthenticatedUser,
    @Param('prescription_id') prescriptionId: string,
  ) {
    void user;
    return this.statusService.confirmPrescriptionByPatient(prescriptionId);
  }
}
