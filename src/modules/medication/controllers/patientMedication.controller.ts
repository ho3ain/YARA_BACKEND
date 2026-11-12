import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';

import { PatientMedicationService } from '../services/patientMedication.service';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { PatientContextQueryDto } from '../../userProfile/dto/patient-context-query.dto';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { AuthUser } from '../../auth/decorators/user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { Roles } from '../../auth/decorators/roles.decorator';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { CreatePatientMedicationDto } from '../dto/create-patient-medication.dto';
import { UpdatePatientMedicationDto } from '../dto/update-patient-medication.dto';
import { PatientMedicationListQueryDto } from '../dto/patient-medication-list-query.dto';

@ApiTags('medication')
@Controller('medication/my')
@UseGuards(JwtAccessGuard, RolesGuard)
@ApiBearerAuth('bearer')
export class PatientMedicationController {
  constructor(
    private readonly service: PatientMedicationService,
    private readonly patientAccess: PatientAccessService,
  ) {}

  @ApiBearerAuth('bearer')
  @Get()
  @Roles('patient', 'caregiver', 'pharmacist')
  async list(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: PatientMedicationListQueryDto,
  ) {
    const { patient_id, ...filters } = query;
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      patient_id,
      CaregiverPermission.VIEW_MEDICATIONS,
    );
    return this.service.listPatientMedications(patientId, filters);
  }

  @Post()
  @Roles('patient', 'caregiver', 'pharmacist')
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
    @Body() dto: CreatePatientMedicationDto,
  ) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      context.patient_id,
      CaregiverPermission.EDIT_MEDICATIONS,
    );
    return this.service.addPatientMedication(patientId, dto);
  }

  @Get(':patientMedicationId')
  @Roles('patient', 'caregiver', 'pharmacist')
  async get(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
    @Param('patientMedicationId', ParseUUIDPipe) id: string,
  ) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      context.patient_id,
      CaregiverPermission.VIEW_MEDICATIONS,
    );
    return this.service.getPatientMedicationOrFail(patientId, id);
  }

  @Get(':patientMedicationId/adherence')
  @Roles('patient', 'caregiver', 'pharmacist')
  async getAdherence(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
    @Param('patientMedicationId', ParseUUIDPipe) id: string,
  ) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      context.patient_id,
      CaregiverPermission.VIEW_ADHERENCE,
    );
    return this.service.getMedicationAdherence(patientId, id);
  }

  @Patch(':patientMedicationId')
  @Roles('patient', 'caregiver', 'pharmacist')
  async update(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
    @Param('patientMedicationId', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePatientMedicationDto,
  ) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      context.patient_id,
      CaregiverPermission.EDIT_MEDICATIONS,
    );
    return this.service.updatePatientMedication(patientId, id, dto);
  }

  @Delete(':patientMedicationId')
  @Roles('patient', 'caregiver', 'pharmacist')
  async delete(
    @AuthUser() actor: AuthenticatedUser,
    @Query() context: PatientContextQueryDto,
    @Param('patientMedicationId', ParseUUIDPipe) id: string,
  ) {
    const patientId = await this.patientAccess.resolvePatientIdForActor(
      actor,
      context.patient_id,
      CaregiverPermission.EDIT_MEDICATIONS,
    );
    return this.service.deletePatientMedication(patientId, id);
  }
}
