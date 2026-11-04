import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiHeader } from '@nestjs/swagger';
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
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description:
      'Optional stable key for one save attempt. Same actor and payload replay the original record; a different payload conflicts. Current authorization is rechecked.',
  })
  @Post()
  async create(
    @AuthUser() actor: AuthenticatedUser,
    @Body() dto: CreateMeasurementRecordDto,
    @Headers('Idempotency-Key') idempotencyKey?: string,
    @Query() query: PatientContextQueryDto = {},
  ) {
    if (
      dto.patient_id &&
      query.patient_id &&
      dto.patient_id !== query.patient_id
    ) {
      throw new BadRequestException('Conflicting patient identifiers');
    }
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      dto.patient_id ?? query.patient_id,
      CaregiverPermission.LOG_MEASUREMENTS,
    );
    return this.service.create(actor.user_id, patient, dto, idempotencyKey);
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
    return this.service.list(patient.patient_id, actor.user_id);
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
    return this.service.getForPatient(patient.patient_id, id, actor.user_id);
  }
}
