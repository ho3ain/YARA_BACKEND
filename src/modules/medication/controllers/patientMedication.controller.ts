import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';

import { PatientMedicationService } from '../services/patientMedication.service';

import { Roles } from '../../auth/decorators/roles.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';

import { CreatePatientMedicationDto } from '../dto/create-patient-medication.dto';
import { UpdatePatientMedicationDto } from '../dto/update-patient-medication.dto';
import { PatientMedicationListQueryDto } from '../dto/patient-medication-list-query.dto';

@Controller('medication/my')
@UseGuards(JwtAccessGuard, RolesGuard)
export class PatientMedicationController {
  constructor(private readonly service: PatientMedicationService) {}

  private getPatientId(req: any) {
    const patientId = req.user?.patient_id;

    if (!patientId) {
      throw new BadRequestException('patient_id is missing from access token');
    }

    return patientId;
  }

  @Get()
  @Roles('patient', 'caregiver', 'pharmacist')
  list(@Req() req: any, @Query() query: PatientMedicationListQueryDto) {
    return this.service.listPatientMedications(this.getPatientId(req), query);
  }

  @Post()
  @Roles('patient', 'caregiver', 'pharmacist')
  create(@Req() req: any, @Body() dto: CreatePatientMedicationDto) {
    return this.service.addPatientMedication(this.getPatientId(req), dto);
  }

  @Get(':patientMedicationId')
  @Roles('patient', 'caregiver', 'pharmacist')
  get(
    @Req() req: any,
    @Param('patientMedicationId', ParseUUIDPipe) id: string,
  ) {
    return this.service.getPatientMedicationOrFail(this.getPatientId(req), id);
  }

  @Get(':patientMedicationId/adherence')
  @Roles('patient', 'caregiver', 'pharmacist')
  getAdherence(
    @Req() req: any,
    @Param('patientMedicationId', ParseUUIDPipe) id: string,
  ) {
    return this.service.getMedicationAdherence(this.getPatientId(req), id);
  }

  @Patch(':patientMedicationId')
  @Roles('patient', 'caregiver', 'pharmacist')
  update(
    @Req() req: any,
    @Param('patientMedicationId', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePatientMedicationDto,
  ) {
    return this.service.updatePatientMedication(
      this.getPatientId(req),
      id,
      dto,
    );
  }

  @Delete(':patientMedicationId')
  @Roles('patient', 'caregiver', 'pharmacist')
  delete(
    @Req() req: any,
    @Param('patientMedicationId', ParseUUIDPipe) id: string,
  ) {
    return this.service.deletePatientMedication(this.getPatientId(req), id);
  }
}
