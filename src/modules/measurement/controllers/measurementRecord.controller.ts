import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {ApiTags, ApiBearerAuth} from '@nestjs/swagger';
import { AuthUser } from '../../auth/decorators/user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAccessGuard } from '../../auth/guards/jwt-access.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { PatientContextQueryDto } from '../../userProfile/dto/patient-context-query.dto';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CreateMeasurementRecordDto } from '../dto/create-record.dto';
import { MeasurementRecordService } from '../services/MeasurementRecord.service';

@ApiTags('measurement')
@Controller('measurement/records')
@UseGuards(JwtAccessGuard, RolesGuard)
@Roles('patient', 'caregiver')
@ApiBearerAuth('bearer')
export class MeasurementRecordController {
  constructor(
    private readonly service: MeasurementRecordService,
    private readonly patientAccess: PatientAccessService,
  ) {}

  @ApiBearerAuth('bearer')
  @Post()
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateMeasurementRecordDto,
  ) {
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      dto.patient_id,
      CaregiverPermission.EDIT_MEASUREMENTS,
    );
    return this.service.create(actor.user_id, patient, dto);
  }

  @Get()
  async list(
    @AuthUser() actor: AuthenticatedUser,
    @Query() query: PatientContextQueryDto,
  ) {
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      query.patient_id,
      CaregiverPermission.VIEW_MEASUREMENTS,
    );
    return this.service.list(patient.patient_id);
  }

  @Get(':id')
  async get(
    @AuthUser() actor: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PatientContextQueryDto,
  ) {
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      query.patient_id,
      CaregiverPermission.VIEW_MEASUREMENTS,
    );
    return this.service.getForPatient(patient.patient_id, id);
  }
}
