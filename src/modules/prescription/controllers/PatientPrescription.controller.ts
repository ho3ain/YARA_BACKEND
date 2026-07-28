import { Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';

import { PatientPrescriptionService } from '../services/patientPrescription.service';

import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';

interface JwtRequest extends Request {
  user: {
    user_id: string;
    role: string;
  };
}

@Controller('patient/prescriptions')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('PATIENT')
export class PatientPrescriptionController {
  constructor(
    private readonly patientPrescriptionService: PatientPrescriptionService,
  ) {}

  @Get('my')
  getMyPrescriptions(@Req() req: JwtRequest) {
    return this.patientPrescriptionService.getMyPatientPrescriptions(
      req.user.user_id,
    );
  }

  @Get(':id')
  getPatientPrescription(@Req() req: JwtRequest, @Param('id') id: string) {
    return this.patientPrescriptionService.getPrescriptionForPatientOrFail(
      id,
      req.user.user_id,
    );
  }

  @Post(':id/accept')
  acceptPrescription(@Req() req: JwtRequest, @Param('id') id: string) {
    return this.patientPrescriptionService.acceptPrescriptionByPatient(
      id,
      req.user.user_id,
    );
  }
}
