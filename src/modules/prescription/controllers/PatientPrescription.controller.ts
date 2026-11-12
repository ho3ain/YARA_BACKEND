import { Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { PatientPrescriptionService } from '../services/patientPrescription.service';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

@ApiTags('prescription')
@ApiBearerAuth('bearer')
@Controller('patient/prescriptions')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('patient')
export class PatientPrescriptionController {
  constructor(
    private readonly patientPrescriptionService: PatientPrescriptionService,
    private readonly patientAccess: PatientAccessService,
  ) {}

  @Get('my')
  async getMyPrescriptions(@AuthUser() actor: AuthenticatedUser) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(actor);
    return this.patientPrescriptionService.getMyPatientPrescriptions(patientId);
  }

  @Get(':id')
  async getPatientPrescription(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(actor);
    return this.patientPrescriptionService.getPrescriptionForPatientOrFail(
      id,
      patientId,
    );
  }

  @Post(':id/accept')
  async acceptPrescription(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(actor);
    return this.patientPrescriptionService.acceptPrescriptionByPatient(
      id,
      patientId,
    );
  }
}
